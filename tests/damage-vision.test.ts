import { afterEach, describe, expect, it, vi } from "vitest";
import { suggestLinesFromPhotos } from "@/src/lib/damage-vision";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function modelReplies(content: string) {
  vi.stubEnv("LLM_BASE_URL", "https://llm.example/v1");
  vi.stubEnv("LLM_API_KEY", "k");
  vi.stubEnv("LLM_MODEL", "vision-model");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }))));
}

describe("damage photo review", () => {
  it("returns no lines and says so when no model is configured", async () => {
    for (const key of ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL", "LLM_VISION_MODEL", "HF_TOKEN", "HF_VISION_MODEL"]) vi.stubEnv(key, "");
    const result = await suggestLinesFromPhotos(["https://photo"], "");
    expect(result).toMatchObject({ lines: [], model: "none" });
  });

  it("keeps valid lines, drops invalid ones, never carries a price, and caps confidence", async () => {
    modelReplies(JSON.stringify({ notes: "Check rear body panel.", lines: [
      { description: "Replace rear bumper cover", kind: "part", units: 1, confidence: "high", price: 450 },
      { description: "Repair left quarter panel", kind: "body", units: 3.5, confidence: "medium" },
      { description: "Made-up fee", kind: "fee", units: 1 },
      { description: "", kind: "body", units: 2 },
      { description: "Blend trunk lid", kind: "paint", units: 999 }
    ] }));
    const result = await suggestLinesFromPhotos(["https://photo"], "2019 Honda Accord");
    expect(result.lines).toEqual([
      { description: "Replace rear bumper cover", kind: "part", quantity: 1, confidence: "low" },
      { description: "Repair left quarter panel", kind: "body", quantity: 3.5, confidence: "medium" },
      { description: "Blend trunk lid", kind: "paint", quantity: 40, confidence: "low" }
    ]);
    expect(JSON.stringify(result.lines)).not.toContain("price");
    expect(result.notes).toBe("Check rear body panel.");
  });

  it("degrades to manual entry on unreadable model output", async () => {
    modelReplies("sorry, I can't help");
    const result = await suggestLinesFromPhotos(["https://photo"], "");
    expect(result.lines).toEqual([]);
  });
});
