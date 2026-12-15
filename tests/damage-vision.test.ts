import { afterEach, describe, expect, it, vi } from "vitest";
import { suggestLinesFromPhotos } from "@/src/lib/damage-vision";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function modelReplies(content: string) {
  vi.stubEnv("LLM_BASE_URL", "https://llm.example/v1");
  vi.stubEnv("LLM_API_KEY", "k");
  vi.stubEnv("LLM_MODEL", "vision-model");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).startsWith("https://photo")
    ? new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { "content-type": "image/jpeg" } })
    : new Response(JSON.stringify({ choices: [{ message: { content } }] }))));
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

  it("sends the photos inline as data URLs, not as links the provider must fetch", async () => {
    modelReplies(JSON.stringify({ lines: [], notes: "" }));
    await suggestLinesFromPhotos(["https://photo/a.jpg"], "");
    const fetchMock = vi.mocked(fetch);
    const modelCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/chat/completions"))!;
    const body = JSON.parse(String((modelCall[1] as RequestInit).body));
    const image = body.messages[1].content.find((part: { type: string }) => part.type === "image_url");
    expect(image.image_url.url).toBe("data:image/jpeg;base64,/9j/");
  });

  it("shows the provider's own error message when a review fails", async () => {
    vi.stubEnv("LLM_BASE_URL", ""); vi.stubEnv("HF_TOKEN", "");
    vi.stubEnv("LLM_BASE_URL", "https://api.anthropic.com/v1"); vi.stubEnv("LLM_API_KEY", "k"); vi.stubEnv("LLM_VISION_MODEL", "claude-x");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).startsWith("https://photo")
      ? new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } })
      : new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "model: claude-x not found" } }), { status: 400 })));
    const result = await suggestLinesFromPhotos(["https://photo/a.jpg"], "");
    expect(result.notes).toBe("AI photo review failed (400: model: claude-x not found). Add lines manually.");
  });

  it("says so when no photo could be loaded, without calling the model", async () => {
    modelReplies("{}");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    const result = await suggestLinesFromPhotos(["https://photo/missing.jpg"], "");
    expect(result.notes).toMatch(/Couldn't load the photos/);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it("says how many photos were left out of the review", async () => {
    modelReplies(JSON.stringify({ lines: [], notes: "Front bumper damage visible." }));
    const model = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("missing") ? new Response("", { status: 404 }) : model(url)));
    const result = await suggestLinesFromPhotos(["https://photo/a.jpg", "https://photo/missing.jpg"], "");
    expect(result.notes).toBe("Front bumper damage visible. 1 of 2 photos couldn't be included (too large or unavailable), so check those by eye.");
  });
});
