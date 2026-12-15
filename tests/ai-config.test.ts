import { afterEach, describe, expect, it, vi } from "vitest";
import { aiEndpoint, aiStatus, samplingFor } from "@/src/lib/ai-config";

const clear = ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL", "LLM_VISION_MODEL", "LLM_PRICE_MATCH_MODEL", "HF_TOKEN", "HF_BASE_URL", "HF_PRICE_MATCH_MODEL", "HF_VISION_MODEL", "HF_TRIAGE_MODEL"];
afterEach(() => vi.unstubAllEnvs());
function setEnv(values: Record<string, string>) {
  for (const key of clear) vi.stubEnv(key, "");
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

describe("AI configuration", () => {
  it("uses the app's Hugging Face connection for every feature by default", () => {
    setEnv({ HF_TOKEN: "hf", HF_PRICE_MATCH_MODEL: "org/chat", HF_VISION_MODEL: "org/vision" });
    expect(aiEndpoint("vision")).toEqual({ baseUrl: "https://router.huggingface.co/v1", apiKey: "hf", model: "org/vision", provider: "huggingface" });
    expect(aiEndpoint("triage")?.model).toBe("org/chat"); // falls back to the price-match model
    expect(aiEndpoint("price_match")?.model).toBe("org/chat");
  });

  it("leaves photo review off when no vision model is set, instead of sending photos to a text model", () => {
    setEnv({ HF_TOKEN: "hf", HF_PRICE_MATCH_MODEL: "org/chat" });
    expect(aiEndpoint("vision")).toBeNull();
  });

  it("lets LLM_* override photo review, incident summaries and price matching", () => {
    setEnv({ HF_TOKEN: "hf", HF_PRICE_MATCH_MODEL: "org/chat", HF_VISION_MODEL: "org/vision",
      LLM_BASE_URL: "https://api.example.com/v1/", LLM_API_KEY: "k", LLM_MODEL: "m", LLM_VISION_MODEL: "mv" });
    expect(aiEndpoint("vision")).toMatchObject({ baseUrl: "https://api.example.com/v1", model: "mv", provider: "custom" });
    expect(aiEndpoint("triage")).toMatchObject({ model: "m", provider: "custom" });
    expect(aiEndpoint("price_match")).toMatchObject({ model: "m", provider: "custom" });
  });

  it("reports status without exposing keys", () => {
    setEnv({ HF_TOKEN: "secret-token", HF_VISION_MODEL: "org/vision" });
    const status = aiStatus();
    expect(status.vision).toEqual({ provider: "huggingface", model: "org/vision" });
    expect(status.triage).toBeNull();
    expect(JSON.stringify(status)).not.toContain("secret-token");
  });

  it("never sends a temperature to Anthropic (current Claude models reject values below 1)", () => {
    expect(samplingFor({ baseUrl: "https://api.anthropic.com/v1" })).toEqual({});
    expect(samplingFor({ baseUrl: "https://router.huggingface.co/v1" })).toEqual({ temperature: 0 });
    expect(samplingFor({ baseUrl: "https://api.openai.com/v1" })).toEqual({ temperature: 0 });
    expect(samplingFor({ baseUrl: "https://notanthropic.com.example/v1" })).toEqual({ temperature: 0 });
  });

  it("routes photo review and incident summaries to Claude when LLM_* points at Anthropic", () => {
    setEnv({ HF_TOKEN: "hf", HF_PRICE_MATCH_MODEL: "org/chat", HF_VISION_MODEL: "org/vision",
      LLM_BASE_URL: "https://api.anthropic.com/v1", LLM_API_KEY: "sk-ant", LLM_MODEL: "claude-sonnet-5-5", LLM_VISION_MODEL: "claude-sonnet-5-5" });
    expect(aiEndpoint("vision")).toMatchObject({ baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5", provider: "custom" });
    expect(aiEndpoint("triage")).toMatchObject({ model: "claude-sonnet-5-5", provider: "custom" });
    expect(aiEndpoint("price_match")).toMatchObject({ model: "claude-sonnet-5-5", provider: "custom" });
  });

  it("uses LLM_PRICE_MATCH_MODEL for price matching when set", () => {
    setEnv({ LLM_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai", LLM_API_KEY: "g", LLM_MODEL: "gemini-a", LLM_PRICE_MATCH_MODEL: "gemini-b" });
    expect(aiEndpoint("price_match")).toMatchObject({ model: "gemini-b", provider: "custom" });
    expect(aiEndpoint("triage")).toMatchObject({ model: "gemini-a" });
  });
});
