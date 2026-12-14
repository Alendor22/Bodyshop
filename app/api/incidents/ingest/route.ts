import { NextRequest, NextResponse } from "next/server";
import { getNearbyIncidents } from "@/src/lib/incident-feed";
import { summarizeIncident } from "@/src/lib/llm-triage";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const secret = process.env.INCIDENT_INGEST_SECRET;
  if (!secret) return NextResponse.json({ error: "incident_ingest_not_configured" }, { status: 503 });
  if (request.headers.get("authorization") !== "Bearer " + secret) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  try {
    const nearby = await getNearbyIncidents();
    const rows = await Promise.all(nearby.map(async (incident) => {
      const triage = await summarizeIncident(incident);
      return { ...incident, ai_summary: triage.summary, ai_confidence: triage.confidence, ai_model: triage.model, human_review_required: true, last_seen_at: new Date().toISOString() };
    }));
    if (rows.length) {
      const { error } = await supabase.from("traffic_incidents").upsert(rows, { onConflict: "source_event_id" });
      if (error) throw error;
    }
    return NextResponse.json({ received: nearby.length, stored: rows.length });
  } catch (error) {
    return NextResponse.json({ error: "incident_ingest_failed", detail: String(error) }, { status: 502 });
  }
}
