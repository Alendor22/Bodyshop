import { aiEndpoint, samplingFor } from "@/src/lib/ai-config";
import type { EstimateKind } from "@/src/lib/estimate-pricing";

export const PHOTO_BUCKET = "damage-photos";
export const MAX_PHOTOS = 8;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const PHOTO_TYPES: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif"
};

// A damage line suggested from photos. It carries no price: the estimate pricing desk sends
// it to the licensed pricebook, which supplies labor hours and part prices.
export type SuggestedLine = {
  description: string;
  kind: Exclude<EstimateKind, "fee">;
  quantity: number;
  confidence: "medium" | "low";
};
export type VisionResult = { lines: SuggestedLine[]; notes: string; model: string };

const KINDS = ["body", "mechanical", "paint", "part", "material"] as const;
type SuggestedKind = (typeof KINDS)[number];

function toLine(raw: Record<string, unknown>): SuggestedLine | null {
  const kind = KINDS.includes(raw.kind as SuggestedKind) ? raw.kind as SuggestedKind : null;
  const description = String(raw.description || "").trim().slice(0, 250);
  const quantity = Number(raw.units ?? raw.quantity);
  if (!kind || !description || !Number.isFinite(quantity) || quantity <= 0) return null;
  const labor = kind === "body" || kind === "mechanical" || kind === "paint";
  return {
    description,
    kind,
    quantity: Math.min(Math.round(quantity * 10) / 10, labor ? 40 : 20),
    confidence: raw.confidence === "medium" ? "medium" : "low"
  };
}

const SYSTEM_PROMPT = [
  "You assist a collision repair estimator by reviewing vehicle damage photos.",
  "Return only JSON: {\"lines\": [{\"description\", \"kind\", \"units\", \"confidence\"}], \"notes\"}.",
  "kind is one of body, mechanical, paint, part, material.",
  "For body, mechanical, and paint lines, units is estimated labor hours. For part and material lines, units is quantity.",
  "confidence is low or medium. Only list damage visible in the photos; do not guess hidden damage, but mention likely hidden-damage checks in notes.",
  "Use short repair-operation wording an estimator would search a labor guide or parts catalog for, e.g. \"Replace rear bumper cover\", \"Refinish left quarter panel\".",
  "Never give prices. notes: one or two sentences for the estimator, including photo quality problems."
].join(" ");

const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * Download each photo on the server and pass it inline as a base64 data URL, so the AI
 * provider never has to fetch our (short-lived, signed) storage links itself.
 */
async function inlineImages(imageUrls: string[]) {
  const images = await Promise.all(imageUrls.map(async (url) => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_INLINE_IMAGE_BYTES) return null;
      const type = (response.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
      return `data:${type};base64,${bytes.toString("base64")}`;
    } catch {
      return null;
    }
  }));
  return images.filter((image): image is string => Boolean(image));
}

/** The provider's own error message, shortened, for the estimate notes and the logs. */
async function providerError(response: Response) {
  const raw = await response.text().catch(() => "");
  let message = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
    message = (typeof parsed.error === "string" ? parsed.error : parsed.error?.message) || parsed.message || raw;
  } catch { /* not JSON */ }
  return message.replace(/\s+/g, " ").trim().slice(0, 240);
}

export async function suggestLinesFromPhotos(imageUrls: string[], context: string): Promise<VisionResult> {
  // Hugging Face (the app's AI provider) by default; LLM_* overrides. See src/lib/ai-config.ts.
  const endpoint = aiEndpoint("vision");
  if (!endpoint) {
    return { lines: [], notes: "AI photo review is not configured. Add lines manually.", model: "none" };
  }
  const { baseUrl, apiKey, model } = endpoint;
  const images = await inlineImages(imageUrls);
  if (!images.length) return { lines: [], notes: "Couldn't load the photos for AI review. Add lines manually.", model };
  const skipped = imageUrls.length - images.length;
  const skippedNote = skipped ? ` ${skipped} of ${imageUrls.length} photos couldn't be included (too large or unavailable), so check those by eye.` : "";
  try {
    const response = await fetch(baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({
        model,
        ...samplingFor(endpoint),
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: context ? "Vehicle / request: " + context.slice(0, 400) : "Vehicle details not provided." },
              ...images.map((url) => ({ type: "image_url", image_url: { url } }))
            ]
          }
        ]
      }),
      signal: AbortSignal.timeout(45_000)
    });
    if (!response.ok) {
      const reason = await providerError(response);
      console.error("ai_photo_review_failed", response.status, model, reason);
      return { lines: [], notes: `AI photo review failed (${response.status}${reason ? ": " + reason : ""}). Add lines manually.`, model };
    }
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const text = payload.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || "{}") as { lines?: unknown[]; notes?: unknown };
    const lines = (Array.isArray(parsed.lines) ? parsed.lines : [])
      .slice(0, 40)
      .map((line) => toLine((line || {}) as Record<string, unknown>))
      .filter((line): line is SuggestedLine => line !== null);
    return { lines, notes: (String(parsed.notes || "").slice(0, 600) + skippedNote).trim(), model };
  } catch {
    return { lines: [], notes: "AI photo review timed out or returned unreadable output. Add lines manually.", model };
  }
}
