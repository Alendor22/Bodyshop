import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = { estimates: [], photo_reviews: [], job_photos: [] };
const createPhotoEstimate = vi.fn();
let staff: string | null = "user_staff";

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const builder: Record<string, unknown> = {
    select() { return builder; },
    eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return builder; },
    order() { return builder; },
    maybeSingle() { return Promise.resolve({ data: (db[table] || []).find((row) => filters.every((f) => f(row))) || null, error: null }); },
    then(resolve: (value: unknown) => void) { resolve({ data: (db[table] || []).filter((row) => filters.every((f) => f(row))), error: null }); }
  };
  return builder;
}
vi.mock("@/src/lib/supabase", () => ({ getSupabase: () => ({ from: query }) }));
vi.mock("@/src/lib/photo-estimate", () => ({ createPhotoEstimate: (...args: unknown[]) => createPhotoEstimate(...args) }));
vi.mock("@/src/lib/staff-auth", () => ({ requireStaff: async () => staff }));

const { POST } = await import("@/app/api/estimates/[estimateId]/review/route");
const EST = "22222222-2222-4222-8222-222222222222";
const JOB = "11111111-1111-4111-8111-111111111111";
const run = (id = EST) => POST(new NextRequest("http://x", { method: "POST" }), { params: Promise.resolve({ estimateId: id }) });

beforeEach(() => {
  staff = "user_staff";
  vi.stubEnv("LLM_BASE_URL", ""); vi.stubEnv("LLM_API_KEY", "");
  vi.stubEnv("HF_TOKEN", "hf"); vi.stubEnv("HF_VISION_MODEL", "org/vision");
  createPhotoEstimate.mockReset().mockResolvedValue({ estimate_id: EST, review_id: "rev-1", photos: [], lines: [{ description: "x" }], notes: "", model: "org/vision" });
  db.estimates = [{ id: EST, job_id: JOB, source: "customer_photos", created_by: "customer-intake", photo_review_id: "rev-1" }];
  db.photo_reviews = [{ id: "rev-1", photo_paths: ["jobs/a.jpg", "jobs/b.jpg"] }];
  db.job_photos = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("Run AI review on an estimate", () => {
  it("re-reviews the estimate's photos in place, keeping its source and author", async () => {
    const response = await run();
    expect(response.status).toBe(200);
    expect(createPhotoEstimate).toHaveBeenCalledWith(expect.anything(), {
      reviewId: "rev-1", jobId: JOB, photoPaths: ["jobs/a.jpg", "jobs/b.jpg"], createdBy: "customer-intake",
      estimateId: EST, source: "customer_photos", keepLinesWhenNoneSuggested: true
    });
  });

  it("falls back to the work order's photos when the estimate has no review", async () => {
    db.estimates[0].photo_review_id = null;
    db.job_photos = [{ job_id: JOB, path: "jobs/c.jpg" }];
    await run();
    expect(createPhotoEstimate.mock.calls[0][1]).toMatchObject({ reviewId: undefined, photoPaths: ["jobs/c.jpg"] });
  });

  it("says so when AI review isn't configured, without touching the estimate", async () => {
    vi.stubEnv("HF_TOKEN", "");
    const response = await run();
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("ai_review_not_configured");
    expect(createPhotoEstimate).not.toHaveBeenCalled();
  });

  it("is staff-only, and 404s for an unknown estimate", async () => {
    staff = null;
    expect((await run()).status).toBe(403);
    staff = "user_staff";
    expect((await run("33333333-3333-4333-8333-333333333333")).status).toBe(404);
  });
});
