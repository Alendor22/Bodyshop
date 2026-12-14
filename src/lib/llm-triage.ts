import type { FeedIncident } from "@/src/lib/incident-feed";

export type TriageResult = {
  summary: string;
  confidence: number;
  classification: "collision" | "vehicle_disabled" | "other";
  model: string;
};

function fallback(incident: FeedIncident): TriageResult {
  return {
    summary: incident.title,
    confidence: incident.category === "collision" ? 0.65 : 0.4,
    classification: incident.category,
    model: "rules-fallback"
  };
}

export async function summarizeIncident(incident: FeedIncident): Promise<TriageResult> {
  const baseUrl = process.env.LLM_BASE_URL?.replace(/\/$/, "");
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  if (!baseUrl || !apiKey || !model) return fallback(incident);

  try {
    const response = await fetch(baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: "system", content: "Summarize public traffic alert text for a repair-shop staff queue. Return JSON with summary, confidence from 0 to 1, and classification as collision, vehicle_disabled, or other. Use only supplied text. Do not infer damage, injured people, identity, contact details, or need for service." },
          { role: "user", content: incident.title + "\n" + incident.description }
        ]
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return fallback(incident);
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const text = payload.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || "{}") as Partial<TriageResult>;
    const accepted = ["collision", "vehicle_disabled", "other"];
    return {
      summary: String(parsed.summary || incident.title).slice(0, 400),
      confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0)),
      classification: accepted.includes(String(parsed.classification)) ? parsed.classification as TriageResult["classification"] : incident.category,
      model
    };
  } catch {
    return fallback(incident);
  }
}
