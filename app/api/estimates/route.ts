import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { calculateEstimate, defaultRateCard, type EstimateLine } from "@/src/lib/estimate-pricing";
import { getSupabase } from "@/src/lib/supabase";
import { requireStaff } from "@/src/lib/staff-auth";

export const runtime = "nodejs";
const inputSchema = z.object({
  job_id: z.string().uuid().nullable().optional(),
  vehicle: z.record(z.string(), z.unknown()).default({}),
  lines: z.array(z.object({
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
  })).max(100),
  storage_days: z.number().int().min(0).max(90).default(0),
  selection_model: z.string().max(160).optional()
});
export async function GET() {
  const staffId=await requireStaff();
  if (!staffId) return NextResponse.json({error:"staff_access_not_configured_or_not_allowed"},{status:503});
  const supabase=getSupabase();
  if (!supabase) return NextResponse.json({error:"database_not_configured"},{status:503});
  const {data,error}=await supabase.from("estimates").select("id,job_id,vehicle,totals,status,created_at").order("created_at",{ascending:false}).limit(100);
  if (error) return NextResponse.json({error:"estimate_query_failed"},{status:502});
  return NextResponse.json({estimates:data||[]});
}
export async function POST(request:NextRequest) {
  const staffId=await requireStaff();
  if (!staffId) return NextResponse.json({error:"staff_access_not_configured_or_not_allowed"},{status:503});
  const parsed=inputSchema.safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return NextResponse.json({error:"invalid_estimate",details:parsed.error.flatten()},{status:400});
  const supabase=getSupabase();
  if (!supabase) return NextResponse.json({error:"database_not_configured"},{status:503});
  if (parsed.data.job_id) {
    const {data:job,error:jobError}=await supabase.from("jobs").select("id").eq("id",parsed.data.job_id).maybeSingle();
    if (jobError||!job) return NextResponse.json({error:"work_order_not_found"},{status:404});
  }
  const estimate=calculateEstimate(parsed.data.lines as EstimateLine[],defaultRateCard,parsed.data.storage_days);
  const {data,error}=await supabase.from("estimates").insert({
    job_id:parsed.data.job_id||null,vehicle:parsed.data.vehicle,lines:estimate.lines,totals:estimate,
    selection_model:parsed.data.selection_model||"source-bound comparator",status:"draft",created_by:staffId
  }).select("id,job_id,status,totals,created_at").single();
  if (error||!data) return NextResponse.json({error:"estimate_save_failed"},{status:502});
  return NextResponse.json({estimate:data},{status:201});
}
