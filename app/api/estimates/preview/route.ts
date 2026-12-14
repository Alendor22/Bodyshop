import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { calculateEstimate, defaultRateCard, type EstimateLine } from "@/src/lib/estimate-pricing";

export const runtime = "nodejs";
const lineSchema = z.object({
  description: z.string().min(1).max(250),
  kind: z.enum(["body", "mechanical", "paint", "part", "material", "fee"]),
  units: z.number().min(0).max(1000),
  unit_price: z.number().min(0).max(100000),
  taxable: z.boolean(),
  price_source: z.string().min(1).max(120),
  source_reference: z.string().max(250).nullable().optional(),
  source_checked_at: z.string().datetime().nullable().optional(),
  confidence: z.enum(["high", "medium", "low"])
});
const inputSchema = z.object({ lines: z.array(lineSchema).max(100), storage_days: z.number().int().min(0).max(90).default(0) });

export async function POST(request: NextRequest) {
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_estimate_input", details: parsed.error.flatten() }, { status: 400 });
  const estimate = calculateEstimate(parsed.data.lines as EstimateLine[], defaultRateCard, parsed.data.storage_days);
  return NextResponse.json({ estimate, preliminary: true, human_review_required: true });
}
