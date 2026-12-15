import { NextResponse } from "next/server";
import { runIncidentIngest } from "@/src/lib/incident-ingest";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 30;

// Staff Refresh pulls the live NJ511 feed, so the dashboard stays current even when the
// scheduled GitHub job is late. Skipped if the feed was pulled in the last two minutes.
const MIN_INTERVAL_MS = 2 * 60 * 1000;

export async function POST() {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const { data: latest } = await supabase.from("traffic_incidents")
    .select("last_seen_at").order("last_seen_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  const lastPulled = latest?.last_seen_at ? new Date(latest.last_seen_at as string).getTime() : 0;
  if (Date.now() - lastPulled < MIN_INTERVAL_MS) return NextResponse.json({ skipped: true, last_pulled_at: latest?.last_seen_at || null });

  try {
    const result = await runIncidentIngest(supabase);
    return NextResponse.json({ ...result, skipped: false, last_pulled_at: new Date().toISOString() });
  } catch (error) {
    console.error("incident_refresh_failed", error);
    return NextResponse.json({ error: "incident_refresh_failed" }, { status: 502 });
  }
}
