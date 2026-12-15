import { NextResponse } from "next/server";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";

export async function GET() {
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ incidents: [], configured: false });
  const { data, error } = await supabase.from("traffic_incidents")
    .select("source_event_id,title,description,category,source_url,occurred_at,distance_miles,ai_summary,ai_confidence,last_seen_at")
    .order("occurred_at", { ascending: false, nullsFirst: false })
    .limit(50);
  if (error) return NextResponse.json({ error: "incident_query_failed" }, { status: 502 });
  // Not cached: the dashboard's Refresh must show what was just pulled.
  const lastPulled = (data || []).reduce<string | null>((latest, row) =>
    row.last_seen_at && (!latest || row.last_seen_at > latest) ? row.last_seen_at : latest, null);
  return NextResponse.json({ incidents: data || [], configured: true, last_pulled_at: lastPulled }, {
    headers: { "Cache-Control": "no-store" }
  });
}
