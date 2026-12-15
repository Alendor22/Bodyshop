import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { calculateEstimate, defaultRateCard, type EstimateLine } from "@/src/lib/estimate-pricing";
import { signPhotoUrls } from "@/src/lib/photo-estimate";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
const idSchema = z.string().uuid();

// One estimate with its work order, photos and AI notes, for the estimate page.
export async function GET(_request: NextRequest, context: { params: Promise<{ estimateId: string }> }) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const { estimateId } = await context.params;
  if (!idSchema.safeParse(estimateId).success) return NextResponse.json({ error: "invalid_estimate_id" }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const { data: estimate, error } = await supabase.from("estimates")
    .select("id,job_id,vehicle,lines,totals,status,source,selection_model,photo_review_id,storage_days,created_at,updated_at")
    .eq("id", estimateId).maybeSingle();
  if (error) return NextResponse.json({ error: "estimate_query_failed" }, { status: 502 });
  if (!estimate) return NextResponse.json({ error: "estimate_not_found" }, { status: 404 });

  const [job, review] = await Promise.all([
    estimate.job_id
      ? supabase.from("jobs").select("id,customer_name,phone,vehicle_summary,service_type,request_notes,status,assigned_shop_name").eq("id", estimate.job_id).maybeSingle()
      : Promise.resolve({ data: null }),
    estimate.photo_review_id
      ? supabase.from("photo_reviews").select("photo_paths,ai_notes,ai_model").eq("id", estimate.photo_review_id).maybeSingle()
      : Promise.resolve({ data: null })
  ]);
  let photoPaths = (review.data?.photo_paths as string[]) || [];
  if (!photoPaths.length && estimate.job_id) {
    const { data: jobPhotos } = await supabase.from("job_photos").select("path").eq("job_id", estimate.job_id).order("created_at");
    photoPaths = (jobPhotos || []).map((row) => row.path as string);
  }
  const photos = await signPhotoUrls(supabase, photoPaths, 3600);
  return NextResponse.json({ estimate, job: job.data, photos, ai_notes: review.data?.ai_notes || "", ai_model: review.data?.ai_model || "" });
}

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
const updateSchema = z.object({
  // Omitted: keep the current work order. null: make it a standalone estimate.
  job_id: z.string().uuid().nullable().optional(),
  vehicle: z.record(z.string(), z.unknown()).default({}),
  lines: z.array(lineSchema).max(100),
  storage_days: z.number().int().min(0).max(90).default(0),
  selection_model: z.string().max(160).optional()
});

// Save priced lines back onto the same estimate (instead of creating a new one).
export async function PUT(request: NextRequest, context: { params: Promise<{ estimateId: string }> }) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const { estimateId } = await context.params;
  if (!idSchema.safeParse(estimateId).success) return NextResponse.json({ error: "invalid_estimate_id" }, { status: 400 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_estimate", details: parsed.error.flatten() }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  if (parsed.data.job_id) {
    const { data: job, error: jobError } = await supabase.from("jobs").select("id").eq("id", parsed.data.job_id).maybeSingle();
    if (jobError) return NextResponse.json({ error: "job_lookup_failed" }, { status: 502 });
    if (!job) return NextResponse.json({ error: "work_order_not_found" }, { status: 404 });
  }

  const totals = calculateEstimate(parsed.data.lines as EstimateLine[], defaultRateCard, parsed.data.storage_days);
  const update: Record<string, unknown> = {
    vehicle: parsed.data.vehicle, lines: totals.lines, totals, storage_days: parsed.data.storage_days,
    status: "draft", updated_at: new Date().toISOString()
  };
  if (parsed.data.job_id !== undefined) update.job_id = parsed.data.job_id;
  if (parsed.data.selection_model) update.selection_model = parsed.data.selection_model;
  const { data, error } = await supabase.from("estimates").update(update).eq("id", estimateId).select("id,job_id,status,totals,storage_days").maybeSingle();
  if (error) return NextResponse.json({ error: "estimate_save_failed" }, { status: 502 });
  if (!data) return NextResponse.json({ error: "estimate_not_found" }, { status: 404 });
  return NextResponse.json({ estimate: data });
}
