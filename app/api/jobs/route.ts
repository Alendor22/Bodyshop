import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { choosePartner, routeDisposition, type CooperativeShop } from "@/src/lib/cooperative-routing";
import { getSupabase } from "@/src/lib/supabase";
import { requireStaff } from "@/src/lib/staff-auth";

export const runtime = "nodejs";

// Public intake limits: a phone number may open this many requests per window.
const INTAKE_LIMIT = Number(process.env.INTAKE_LIMIT_PER_PHONE || 3);
const INTAKE_WINDOW_MINUTES = Number(process.env.INTAKE_WINDOW_MINUTES || 60);

const jobInput = z.object({
  incident_id: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  customer_name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(7).max(30).regex(/^[\d\s()+.-]+$/),
  vehicle_summary: z.string().trim().min(3).max(180),
  service_type: z.enum(["collision", "mechanical", "glass", "paint", "tow"]),
  pickup_zip: z.string().trim().regex(/^\d{5}$/),
  request_notes: z.string().trim().max(1500).optional().default(""),
  share_with_cooperative: z.literal(true),
  // Honeypot: real forms leave this hidden field empty; bots tend to fill it.
  website: z.string().max(0).optional()
});

function normalizePhone(phone: string) {
  return phone.replace(/\D/g, "");
}

export async function GET() {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  const { data, error } = await supabase.from("jobs")
    .select("id,source_incident_id,customer_name,vehicle_summary,service_type,status,assigned_shop_name,created_at,estimates(id,created_at),job_photos(count)")
    .order("created_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: "job_query_failed" }, { status: 502 });
  // Flatten: latest estimate id and photo count per work order.
  const jobs = (data || []).map(({ estimates, job_photos, ...job }) => {
    const latest = ((estimates || []) as Array<{ id: string; created_at: string }>)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const photoCount = ((job_photos || []) as Array<{ count: number }>)[0]?.count || 0;
    return { ...job, estimate_id: latest?.id || null, photo_count: photoCount };
  });
  return NextResponse.json({ jobs });
}

export async function POST(request: NextRequest) {
  const parsed = jobInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "intake_not_configured" }, { status: 503 });
  const input = parsed.data;
  const phone = normalizePhone(input.phone);
  if (phone.length < 7) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  if (input.incident_id) {
    const { data: incident, error: incidentError } = await supabase.from("traffic_incidents")
      .select("source_event_id").eq("source_event_id", input.incident_id).maybeSingle();
    if (incidentError) return NextResponse.json({ error: "incident_lookup_failed" }, { status: 502 });
    if (!incident) return NextResponse.json({ error: "incident_not_found" }, { status: 400 });
  }

  const since = new Date(Date.now() - INTAKE_WINDOW_MINUTES * 60_000).toISOString();
  const [recent, shopsResult] = await Promise.all([
    supabase.from("jobs").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", since),
    supabase.from("cooperative_shops")
      .select("id,name,is_hub,active,service_types,coverage_zips,open_jobs,capacity,priority")
      .eq("active", true)
  ]);
  if (recent.error) return NextResponse.json({ error: "intake_unavailable" }, { status: 502 });
  if ((recent.count || 0) >= INTAKE_LIMIT) {
    return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(INTAKE_WINDOW_MINUTES * 60) } });
  }
  if (shopsResult.error) return NextResponse.json({ error: "shop_directory_unavailable" }, { status: 502 });

  const directory = (shopsResult.data || []) as CooperativeShop[];
  const hub = directory.find((shop) => shop.is_hub);
  if (!hub) return NextResponse.json({ error: "central_shop_not_configured" }, { status: 503 });
  const partner = choosePartner(input, directory);
  const selected = partner || hub;
  const disposition = routeDisposition(partner);

  // Customers get a short-lived token to attach damage photos to this request.
  const photoToken = randomBytes(24).toString("base64url");
  const photoTokenHours = Number(process.env.PHOTO_UPLOAD_TOKEN_HOURS || 24);

  // open_jobs on cooperative_shops is kept in sync by a database trigger (migration 002).
  const { data: job, error } = await supabase.from("jobs").insert({
    source_incident_id: input.incident_id || null,
    customer_name: input.customer_name,
    phone,
    vehicle_summary: input.vehicle_summary,
    service_type: input.service_type,
    pickup_zip: input.pickup_zip,
    request_notes: input.request_notes,
    share_with_cooperative: true,
    assigned_shop_id: selected.id,
    assigned_shop_name: selected.name,
    status: disposition.status,
    routing_reason: disposition.reason,
    customer_authorized_at: new Date().toISOString(),
    photo_upload_token_hash: createHash("sha256").update(photoToken).digest("hex"),
    photo_upload_expires_at: new Date(Date.now() + photoTokenHours * 3_600_000).toISOString()
  }).select("id,status,assigned_shop_name").single();
  if (error || !job) return NextResponse.json({ error: "job_create_failed" }, { status: 502 });

  const { error: eventError } = await supabase.from("job_assignment_events").insert({
    job_id: job.id,
    assigned_shop_id: selected.id,
    assignment_type: partner ? "automatic_partner_match" : "central_hub_fallback",
    reason: disposition.reason
  });
  if (eventError) console.error("job_assignment_event_failed", job.id, eventError.message);
  return NextResponse.json({ job, photo_upload_token: photoToken }, { status: 201 });
}
