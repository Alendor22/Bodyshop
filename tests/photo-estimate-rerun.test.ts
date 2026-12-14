import { beforeEach, describe, expect, it, vi } from "vitest";

const suggest = vi.fn();
vi.mock("@/src/lib/damage-vision", () => ({ PHOTO_BUCKET: "damage-photos", suggestLinesFromPhotos: (...args: unknown[]) => suggest(...args) }));
const { createPhotoEstimate } = await import("@/src/lib/photo-estimate");

type Row = Record<string, unknown>;
let updates: Array<{ table: string; values: Row }> = [];
const supabase = {
  storage: { from: () => ({
    list: async (folder: string) => ({ data: [{ name: "a.jpg" }].map((o) => ({ ...o, folder })), error: null }),
    createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ signedUrl: "https://signed/" + p })), error: null })
  }) },
  from(table: string) {
    let pending: Row | null = null;
    const builder: Record<string, unknown> = {
      select() { return builder; }, eq() { return builder; },
      maybeSingle: async () => ({ data: table === "jobs" ? { vehicle_summary: "2019 Infiniti Q60" } : null, error: null }),
      update(values: Row) { pending = values; return builder; },
      insert(values: Row) { pending = values; return builder; },
      single: async () => { if (pending) updates.push({ table, values: pending }); return { data: { id: table === "photo_reviews" ? "rev-1" : "est-1" }, error: null }; }
    };
    return builder;
  }
};

beforeEach(() => { updates = []; suggest.mockReset(); });
const rerun = () => createPhotoEstimate(supabase as never, {
  reviewId: "rev-1", jobId: "job-1", photoPaths: ["jobs/a.jpg"], createdBy: "customer-intake", estimateId: "est-1", source: "customer_photos", rerun: true
});
const estimateUpdate = () => updates.find((u) => u.table === "estimates")!.values;

describe("re-running the AI review on an existing estimate", () => {
  it("replaces lines and clears stale totals when the AI suggests lines, but keeps vehicle, author and source", async () => {
    suggest.mockResolvedValue({ lines: [{ description: "Replace front bumper cover", kind: "part", quantity: 1, confidence: "low" }], notes: "", model: "m" });
    await rerun();
    const values = estimateUpdate();
    expect(values).toMatchObject({ photo_review_id: "rev-1", totals: {}, status: "draft" });
    expect(values.lines).toHaveLength(1);
    for (const key of ["vehicle", "created_by", "source", "job_id"]) expect(values).not.toHaveProperty(key);
  });

  it("leaves lines and totals untouched when the AI suggests nothing (e.g. the model call failed)", async () => {
    suggest.mockResolvedValue({ lines: [], notes: "AI photo review failed (502).", model: "m" });
    await rerun();
    const values = estimateUpdate();
    for (const key of ["lines", "totals", "vehicle", "status"]) expect(values).not.toHaveProperty(key);
    expect(values).toHaveProperty("photo_review_id", "rev-1");
  });

  it("still fills in vehicle and source when completing a newly claimed estimate", async () => {
    suggest.mockResolvedValue({ lines: [], notes: "", model: "none" });
    await createPhotoEstimate(supabase as never, { jobId: "job-1", photoPaths: ["jobs/a.jpg"], createdBy: "customer-intake", estimateId: "est-1", source: "customer_photos" });
    expect(estimateUpdate()).toMatchObject({ vehicle: { summary: "2019 Infiniti Q60" }, source: "customer_photos", lines: [] });
  });
});
