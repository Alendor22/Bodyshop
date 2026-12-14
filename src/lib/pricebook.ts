import { z } from "zod";
import type { EstimateKind, PriceCandidate } from "@/src/lib/estimate-pricing";

export type PriceLookupLine = {
  line_id: string;
  kind: EstimateKind;
  description: string;
  quantity: number;
  part_number?: string;
};

export type PriceLookupRequest = {
  vehicle: {
    vin?: string;
    year?: number;
    make?: string;
    model?: string;
    trim?: string;
  };
  lines: PriceLookupLine[];
};

const candidateSchema = z.object({
  candidate_id: z.string().min(1).max(160),
  line_id: z.string().min(1).max(80),
  description: z.string().min(1).max(300),
  part_number: z.string().max(100).nullable().default(null),
  unit_price: z.number().min(0).max(1000000).nullable().default(null),
  labor_hours: z.number().min(0).max(500).nullable().default(null),
  source: z.string().min(1).max(120),
  source_reference: z.string().min(1).max(500),
  checked_at: z.string().datetime(),
  confidence: z.enum(["high", "medium", "low"]),
  match_quality: z.enum(["exact", "likely", "weak"]),
  is_compatible: z.boolean(),
  available: z.boolean().nullable().default(null)
});

const providerSchema = z.object({
  provider: z.string().min(1).max(120),
  candidates: z.array(candidateSchema).max(1000)
});

export async function comparePricebook(input: PriceLookupRequest) {
  const endpoint = process.env.PRICEBOOK_COMPARE_URL;
  const apiKey = process.env.PRICEBOOK_API_KEY;
  if (!endpoint || !apiKey) throw new Error("pricebook_not_configured");

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("pricebook_lookup_failed");
  const parsed = providerSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("pricebook_response_invalid");
  return { provider: parsed.data.provider, candidates: parsed.data.candidates as PriceCandidate[] };
}

function deterministicCandidate(candidates: PriceCandidate[]) {
  return candidates
    .filter((candidate) => candidate.is_compatible && candidate.match_quality !== "weak")
    .sort((a, b) => {
      const quality = (value: PriceCandidate) => value.match_quality === "exact" ? 2 : 1;
      const confidence = (value: PriceCandidate) => value.confidence === "high" ? 3 : value.confidence === "medium" ? 2 : 1;
      const available = (value: PriceCandidate) => value.available === false ? 0 : 1;
      return quality(b) - quality(a) || confidence(b) - confidence(a) ||
        available(b) - available(a) ||
        (a.unit_price ?? Number.MAX_SAFE_INTEGER) - (b.unit_price ?? Number.MAX_SAFE_INTEGER);
    })[0];
}

export async function selectPriceCandidates(
  lines: PriceLookupLine[],
  candidates: PriceCandidate[]
): Promise<{ selected: Record<string, string>; method: "hf_model" | "deterministic"; model: string }> {
  const choicesByLine = new Map<string, PriceCandidate[]>();
  for (const line of lines) {
    choicesByLine.set(line.line_id, candidates.filter((candidate) =>
      candidate.line_id === line.line_id && candidate.is_compatible && candidate.match_quality !== "weak"
    ));
  }

  const token = process.env.HF_TOKEN;
  const model = process.env.HF_PRICE_MATCH_MODEL;
  const baseUrl = (process.env.HF_BASE_URL || "https://router.huggingface.co/v1").replace(/\/$/, "");
  if (token && model) {
    try {
      const choices = Array.from(choicesByLine.entries()).flatMap(([lineId, matches]) =>
        matches.map((match) => ({
          line_id: lineId,
          candidate_id: match.candidate_id,
          description: match.description,
          part_number: match.part_number,
          unit_price: match.unit_price,
          labor_hours: match.labor_hours,
          source: match.source,
          confidence: match.confidence,
          match_quality: match.match_quality,
          available: match.available
        }))
      );
      if (choices.length) {
        const response = await fetch(baseUrl + "/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
          body: JSON.stringify({
            model,
            temperature: 0,
            messages: [
              {
                role: "system",
                content: "Choose the best compatible estimate catalog candidate for each repair line. Return JSON only in the form { selections: [{ line_id, candidate_id }] }. Select only candidate IDs supplied in the input. Never create, edit, calculate, or infer a price, labor time, part number, compatibility, or source. Prefer exact fitment and high confidence. If there is no suitable match, omit that line."
              },
              { role: "user", content: JSON.stringify({ requested_lines: lines, candidates: choices }) }
            ]
          }),
          signal: AbortSignal.timeout(10000)
        });
        if (response.ok) {
          const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
          const responseText = payload.choices?.[0]?.message?.content || "";
          const decoded = JSON.parse(responseText.match(/\{[\s\S]*\}/)?.[0] || "{}") as {
            selections?: Array<{ line_id?: string; candidate_id?: string }>;
          };
          const selected: Record<string, string> = {};
          for (const item of decoded.selections || []) {
            const valid = (choicesByLine.get(String(item.line_id)) || [])
              .some((candidate) => candidate.candidate_id === item.candidate_id);
            if (valid && item.line_id && item.candidate_id) selected[item.line_id] = item.candidate_id;
          }
          for (const line of lines) {
            if (!selected[line.line_id]) {
              const fallback = deterministicCandidate(choicesByLine.get(line.line_id) || []);
              if (fallback) selected[line.line_id] = fallback.candidate_id;
            }
          }
          return { selected, method: "hf_model", model };
        }
      }
    } catch {
      // Invalid model output falls through to source-bound deterministic selection.
    }
  }

  const selected: Record<string, string> = {};
  for (const line of lines) {
    const fallback = deterministicCandidate(choicesByLine.get(line.line_id) || []);
    if (fallback) selected[line.line_id] = fallback.candidate_id;
  }
  return { selected, method: "deterministic", model: "source-bound comparator" };
}
