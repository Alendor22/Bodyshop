import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { calculateEstimate, defaultRateCard, type EstimateLine } from "@/src/lib/estimate-pricing";
import { requireStaff } from "@/src/lib/staff-auth";

export const runtime = "nodejs";
const lineSchema = z.object({
  line_id: z.string().max(80).optional(),
  description: z.string().min(1).max(250),
  kind: z.enum(["body", "mechanical", "paint", "part", "material", "fee"]),
  part_number: z.string().max(100).nullable().optional(),
  units: z.number().min(0).max(1000),
  unit_price: z.number().min(0).max(100000),
  taxable: z.boolean(),
  price_source: z.string().min(1).max(120),
  source_reference: z.string().max(500).nullable().optional(),
  source_checked_at: z.string().datetime().nullable().optional(),
  confidence: z.enum(["high", "medium", "low"]),
  selected_candidate_id: z.string().nullable().optional(),
  selection_method: z.enum(["hf_model", "deterministic", "shop_rate_card", "manual"]).optional()
});
const inputSchema = z.object({
  lines: z.array(lineSchema).max(100),
  storage_days: z.number().int().min(0).max(90).default(0)
});

export async function POST(request: NextRequest) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 503 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_estimate_input", details: parsed.error.flatten() }, { status: 400 });
  const estimate = calculateEstimate(parsed.data.lines as EstimateLine[], defaultRateCard, parsed.data.storage_days);
  return NextResponse.json({ estimate, preliminary: true, human_review_required: true });
}
