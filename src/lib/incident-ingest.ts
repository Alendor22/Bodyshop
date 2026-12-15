import type { SupabaseClient } from "@supabase/supabase-js";
import { getNearbyIncidents, type FeedIncident } from "@/src/lib/incident-feed";
import { summarizeIncident } from "@/src/lib/llm-triage";

const LLM_CONCURRENCY = 4;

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

/** Pull the NJ511 feed, summarize new nearby incidents and store them. Used by the scheduled job and by staff Refresh. */
export const NJ511_FEED = "nj511";

/** When the NJ511 feed was last checked successfully, or null if never. */
export async function lastFeedPull(supabase: SupabaseClient) {
  const { data } = await supabase.from("feed_status").select("last_pulled_at").eq("feed", NJ511_FEED).maybeSingle();
  return (data?.last_pulled_at as string | undefined) || null;
}

async function recordPull(supabase: SupabaseClient, received: number) {
  const { error } = await supabase.from("feed_status")
    .upsert({ feed: NJ511_FEED, last_pulled_at: new Date().toISOString(), last_received: received }, { onConflict: "feed" });
  if (error) console.error("feed_status_update_failed", error);
}

export async function runIncidentIngest(supabase: SupabaseClient) {
  const nearby = await getNearbyIncidents();
  if (!nearby.length) {
    await recordPull(supabase, 0);
    return { received: 0, summarized: 0, stored: 0 };
  }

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
  await recordPull(supabase, nearby.length);
  return { received: nearby.length, summarized: newRows.length, stored: newRows.length + knownRows.length };
}
