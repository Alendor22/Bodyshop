import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { defaultRateCard, type EstimateKind } from "@/src/lib/estimate-pricing";
import { comparePricebook, isPriceLookupConfigured, selectPriceCandidates, type PriceLookupRequest } from "@/src/lib/pricebook";
import { requireStaff } from "@/src/lib/staff-auth";

export const runtime = "nodejs";
const inputSchema = z.object({
  vehicle: z.object({
    vin: z.string().max(32).optional(),
    year: z.number().int().min(1900).max(2100).optional(),
    make: z.string().max(100).optional(),
    model: z.string().max(100).optional(),
    trim: z.string().max(100).optional()
  }),
  lines: z.array(z.object({
    line_id: z.string().min(1).max(80),
    kind: z.enum(["body", "mechanical", "paint", "part", "material", "fee"]),
    description: z.string().min(1).max(250),
    quantity: z.number().min(0).max(1000),
    part_number: z.string().max(100).optional(),
    shop_unit_price: z.number().min(0).max(100000).optional(),
    shop_price_reference: z.string().max(250).optional(),
    taxable: z.boolean().default(true)
  })).min(1).max(50)
});

function manualLines(drafts: z.infer<typeof inputSchema>["lines"]) {
  const lines = drafts.map((draft) => {
    const isLabor = ["body", "mechanical", "paint"].includes(draft.kind);
    const rate = draft.kind === "body" ? defaultRateCard.body_rate
      : draft.kind === "mechanical" ? defaultRateCard.mechanical_rate
      : draft.kind === "paint" ? defaultRateCard.paint_rate : 0;
    const hasShopAmount = !isLabor && typeof draft.shop_unit_price === "number";
    const hasReference = Boolean(draft.shop_price_reference?.trim());
    return {
      line_id: draft.line_id,
      description: draft.description,
      kind: draft.kind as EstimateKind,
      units: draft.quantity,
      unit_price: isLabor ? rate : hasShopAmount ? draft.shop_unit_price! : 0,
      taxable: draft.taxable,
      price_source: isLabor ? "Precise Line shop rate card" : hasShopAmount ? "Shop estimate or supplier quote" : "Price required",
      source_reference: isLabor ? "supplied-estimate-rate-card" : hasReference ? draft.shop_price_reference : null,
      source_checked_at: null,
      confidence: isLabor || (hasShopAmount && hasReference) ? "medium" as const : "low" as const,
      selected_candidate_id: null,
      candidates: [],
      selection_method: "manual" as const
    };
  });
  return {
    provider: "Manual shop estimate",
    selection_model: "Manual pricing from supplied estimate / quote",
    selection_method: "manual",
    lines,
    comparisons: [],
    human_review_required: true,
    note: "No public price source credentials are configured. Enter actual shop estimate or supplier quote amounts; labor uses the supplied shop rate card."
  };
}

export async function POST(request: NextRequest) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 503 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_lookup_request", details: parsed.error.flatten() }, { status: 400 });

  if (!isPriceLookupConfigured()) return NextResponse.json(manualLines(parsed.data.lines));

  const requestData = parsed.data as PriceLookupRequest;
  try {
    const result = await comparePricebook(requestData);
    const selection = await selectPriceCandidates(requestData.lines, result.candidates);
    const candidatesById = new Map(result.candidates.map((candidate) => [candidate.candidate_id, candidate]));
    const lines = parsed.data.lines.map((draft) => {
      const candidateId = selection.selected[draft.line_id];
      const candidate = candidateId ? candidatesById.get(candidateId) : undefined;
      const isLabor = ["body", "mechanical", "paint"].includes(draft.kind);
      const preferManualQuote = !isLabor && typeof draft.shop_unit_price === "number" && Boolean(draft.shop_price_reference?.trim());
      const hasValidProviderValue = !preferManualQuote && candidate && candidate.is_compatible && candidate.match_quality !== "weak" &&
        (isLabor ? candidate.labor_hours !== null && candidate.labor_hours !== undefined
          : candidate.unit_price !== null && candidate.unit_price !== undefined);
      const manualShopPrice = !isLabor && typeof draft.shop_unit_price === "number";
      const rate = draft.kind === "body" ? defaultRateCard.body_rate
        : draft.kind === "mechanical" ? defaultRateCard.mechanical_rate
        : draft.kind === "paint" ? defaultRateCard.paint_rate : 0;
      const hasReference = Boolean(draft.shop_price_reference?.trim());
      return {
        line_id: draft.line_id,
        description: draft.description,
        kind: draft.kind as EstimateKind,
        units: hasValidProviderValue && isLabor ? candidate!.labor_hours! : draft.quantity,
        unit_price: hasValidProviderValue && !isLabor ? candidate!.unit_price! : manualShopPrice ? draft.shop_unit_price! : rate,
        taxable: draft.taxable,
        price_source: hasValidProviderValue ? candidate!.source : manualShopPrice ? "Shop estimate or supplier quote" : isLabor ? "Precise Line shop rate card" : "Price required",
        source_reference: hasValidProviderValue ? candidate!.source_reference : manualShopPrice ? (draft.shop_price_reference || null) : isLabor ? "supplied-estimate-rate-card" : null,
        source_checked_at: hasValidProviderValue ? candidate!.checked_at : null,
        confidence: hasValidProviderValue ? candidate!.confidence : manualShopPrice && hasReference ? "medium" as const : isLabor ? "medium" as const : "low" as const,
        selected_candidate_id: hasValidProviderValue ? candidate!.candidate_id : null,
        candidates: result.candidates.filter((item) => item.line_id === draft.line_id),
        selection_method: hasValidProviderValue ? selection.method : manualShopPrice || isLabor ? "manual" as const : "deterministic" as const
      };
    });
    return NextResponse.json({
      provider: result.provider,
      selection_model: selection.model,
      selection_method: selection.method,
      lines,
      comparisons: requestData.lines.map((line) => ({
        line_id: line.line_id,
        candidates: result.candidates.filter((candidate) => candidate.line_id === line.line_id)
      })),
      rate_card: {
        body_rate: defaultRateCard.body_rate,
        mechanical_rate: defaultRateCard.mechanical_rate,
        paint_rate: defaultRateCard.paint_rate,
        tax_rate: defaultRateCard.tax_rate,
        storage_daily: defaultRateCard.storage_daily,
        documentation_fee: defaultRateCard.documentation_fee
      },
      human_review_required: true,
      note: result.provider.startsWith("Reference price list")
        ? "Reference prices were researched from the named retailers on the date shown and are for testing. Confirm the variant (for example sensors or adaptive lights), fitment and current price with the supplier before using."
        : "Marketplace prices are active listings, not collision-industry estimates. Verify part fitment, condition, shipping, and price before using."
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "public_price_source_lookup_failed";
    return NextResponse.json({ error: code }, { status: 502 });
  }
}
