import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getNearbyIncidents, type FeedIncident } from "@/src/lib/incident-feed";
import { summarizeIncident } from "@/src/lib/llm-triage";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 30;

const LLM_CONCURRENCY = 4;

function authorized(header: string | null, secret: string) {
  const expected = Buffer.from("Bearer " + secret);
  const received = Buffer.from(header || "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function POST(request: NextRequest) {
  const secret = process.env.INCIDENT_INGEST_SECRET;
  if (!secret) return NextResponse.json({ error: "incident_ingest_not_configured" }, { status: 503 });
  if (!authorized(request.headers.get("authorization"), secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  try {
    const nearby = await getNearbyIncidents();
    if (!nearby.length) return NextResponse.json({ received: 0, summarized: 0, stored: 0 });

    // Incidents already summarized on an earlier run keep their summary; only new ones go to the LLM.
    const { data: existing, error: existingError } = await supabase.from("traffic_incidents")
      .select("source_event_id")
      .in("source_event_id", nearby.map((incident) => incident.source_event_id))
      .not("ai_summary", "is", null);
    if (existingError) throw existingError;
    const known = new Set((existing || []).map((row) => row.source_event_id as string));
    const fresh = nearby.filter((incident) => !known.has(incident.source_event_id));
    const seenAt = new Date().toISOString();

    const newRows = await mapLimited(fresh, LLM_CONCURRENCY, async (incident: FeedIncident) => {
      const triage = await summarizeIncident(incident);
      return { ...incident, ai_summary: triage.summary, ai_confidence: triage.confidence, ai_model: triage.model, human_review_required: true, last_seen_at: seenAt };
    });
    // Known incidents: refresh feed fields and last_seen_at without touching the stored summary.
    const knownRows = nearby.filter((incident) => known.has(incident.source_event_id))
      .map((incident) => ({ ...incident, last_seen_at: seenAt }));

    for (const rows of [newRows, knownRows]) {
      if (!rows.length) continue;
      const { error } = await supabase.from("traffic_incidents").upsert(rows, { onConflict: "source_event_id" });
      if (error) throw error;
    }
    return NextResponse.json({ received: nearby.length, summarized: newRows.length, stored: newRows.length + knownRows.length });
  } catch (error) {
    console.error("incident_ingest_failed", error);
    return NextResponse.json({ error: "incident_ingest_failed" }, { status: 502 });
  }
}
