// One place that decides which AI endpoint each feature uses.
//
// Every feature talks to an OpenAI-compatible /chat/completions endpoint. By default that is
// the Hugging Face router the app already uses for price matching (HF_TOKEN + HF_BASE_URL),
// with a model per feature. Setting LLM_BASE_URL + LLM_API_KEY overrides this for photo
// review, incident summaries and price matching (for example to use Gemini, Anthropic or
// OpenAI directly).

export type AiPurpose = "vision" | "triage" | "price_match";
export type AiEndpoint = { baseUrl: string; apiKey: string; model: string; provider: "custom" | "huggingface" };

const env = (name: string) => process.env[name]?.trim() || "";
const HF_DEFAULT_BASE = "https://router.huggingface.co/v1";

function modelFor(purpose: AiPurpose, provider: AiEndpoint["provider"]) {
  if (provider === "custom") {
    if (purpose === "vision") return env("LLM_VISION_MODEL") || env("LLM_MODEL");
    if (purpose === "triage") return env("LLM_MODEL");
    return env("LLM_PRICE_MATCH_MODEL") || env("LLM_MODEL");
  }
  if (purpose === "vision") return env("HF_VISION_MODEL");
  if (purpose === "triage") return env("HF_TRIAGE_MODEL") || env("HF_PRICE_MATCH_MODEL");
  return env("HF_PRICE_MATCH_MODEL");
}

/** The endpoint for a feature, or null when that feature's AI isn't configured. */
export function aiEndpoint(purpose: AiPurpose): AiEndpoint | null {
  if (env("LLM_BASE_URL") && env("LLM_API_KEY")) {
    const model = modelFor(purpose, "custom");
    if (model) return { baseUrl: env("LLM_BASE_URL").replace(/\/$/, ""), apiKey: env("LLM_API_KEY"), model, provider: "custom" };
  }
  if (env("HF_TOKEN")) {
    const model = modelFor(purpose, "huggingface");
    if (model) return { baseUrl: (env("HF_BASE_URL") || HF_DEFAULT_BASE).replace(/\/$/, ""), apiKey: env("HF_TOKEN"), model, provider: "huggingface" };
  }
  return null;
}

/**
 * Sampling fields to send with a request. Anthropic's OpenAI-compatible endpoint rejects any
 * temperature below 1 on current Claude models (HTTP 400), so it gets none; other providers
 * get temperature 0 for repeatable answers.
 */
export function samplingFor(endpoint: Pick<AiEndpoint, "baseUrl">): { temperature?: number } {
  return /(^|\.)anthropic\.com/i.test(new URL(endpoint.baseUrl).hostname) ? {} : { temperature: 0 };
}

/** Which AI features are switched on, for the health check. Never includes keys. */
export function aiStatus() {
  return Object.fromEntries((["vision", "triage", "price_match"] as AiPurpose[]).map((purpose) => {
    const endpoint = aiEndpoint(purpose);
    return [purpose, endpoint ? { provider: endpoint.provider, model: endpoint.model } : null];
  }));
}
