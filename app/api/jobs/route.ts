import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { choosePartner, routeDisposition, type CooperativeShop } from "@/src/lib/cooperative-routing";
import { getSupabase } from "@/src/lib/supabase";
import { requireStaff } from "@/src/lib/staff-auth";

export const runtime = "nodejs";

const jobInput = z.object({
  customer_name: z.string().min(1).max(120),
  phone: z.string().min(7).max(30),
  vehicle_summary: z.string().min(3).max(180),
  service_type: z.enum(["collision", "mechanical", "glass", "paint", "tow"]),
  pickup_zip: z.string().regex(/^\\d{5}$/),
  request_notes: z.string().max(1500).optional().default(""),
  share_with_cooperative: z.literal(true)
});

export async function GET() {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 503 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  const { data, error } = await supabase.from("jobs")
    .select("id,customer_name,vehicle_summary,service_type,status,assigned_shop_name,created_at")
    .order("created_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: "job_query_failed" }, { status: 502 });
  return NextResponse.json({ jobs: data || [] });
}

export async function POST(request: NextRequest) {
  const parsed = jobInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "intake_not_configured" }, { status: 503 });

  const { data: shops, error: shopsError } = await supabase.from("cooperative_shops")
    .select("id,name,is_hub,active,service_types,coverage_zips,open_jobs,capacity,priority")
    .eq("active", true);
  if (shopsError) return NextResponse.json({ error: "shop_directory_unavailable" }, { status: 502 });
  const directory = (shops || []) as CooperativeShop[];
  const hub = directory.find((shop) => shop.is_hub);
  if (!hub) return NextResponse.json({ error: "central_shop_not_configured" }, { status: 503 });
  const partner = choosePartner(parsed.data, directory);
  const selected = partner || hub;
  const disposition = routeDisposition(partner);

  const { data: job, error } = await supabase.from("jobs").insert({
    customer_name: parsed.data.customer_name,
    phone: parsed.data.phone,
    vehicle_summary: parsed.data.vehicle_summary,
    service_type: parsed.data.service_type,
    pickup_zip: parsed.data.pickup_zip,
    request_notes: parsed.data.request_notes,
    share_with_cooperative: true,
    assigned_shop_id: selected.id,
    assigned_shop_name: selected.name,
    status: disposition.status,
    routing_reason: disposition.reason,
    customer_authorized_at: new Date().toISOString()
  }).select("id,status,assigned_shop_name").single();
  if (error || !job) return NextResponse.json({ error: "job_create_failed" }, { status: 502 });

  await supabase.from("job_assignment_events").insert({
    job_id: job.id,
    assigned_shop_id: selected.id,
    assignment_type: partner ? "automatic_partner_match" : "central_hub_fallback",
    reason: disposition.reason
  });
  return NextResponse.json({ job }, { status: 201 });
}
