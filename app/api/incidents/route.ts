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
  // Feed refreshes every ~5 minutes; let the CDN serve repeat dashboard loads for a minute.
  return NextResponse.json({ incidents: data || [], configured: true }, {
    headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=240" }
  });
}
