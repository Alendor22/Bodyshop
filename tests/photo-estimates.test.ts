import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = { jobs: [], job_photos: [], estimates: [], photo_reviews: [] };
const createPhotoEstimate = vi.fn();

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const builder: Record<string, unknown> = {
    select() { return builder; },
    eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return builder; },
    order() { return builder; },
    limit() { return builder; },
    maybeSingle() { return Promise.resolve({ data: (db[table] || []).find((row) => filters.every((f) => f(row))) || null, error: null }); },
    then(resolve: (value: unknown) => void) { resolve({ data: (db[table] || []).filter((row) => filters.every((f) => f(row))), error: null }); }
  };
  return builder;
}

vi.mock("@/src/lib/supabase", () => ({ getSupabase: () => ({ from: query }) }));
vi.mock("@/src/lib/photo-estimate", () => ({ createPhotoEstimate: (...args: unknown[]) => createPhotoEstimate(...args) }));
let staff: string | null = "user_staff";
vi.mock("@/src/lib/staff-auth", () => ({ requireStaff: async () => staff }));

const complete = (await import("@/app/api/jobs/[jobId]/photos/complete/route")).POST;
const analyze = (await import("@/app/api/estimates/analyze/route")).POST;

const JOB = "11111111-1111-4111-8111-111111111111";
const TOKEN = "customer-token";
const post = (url: string, body: unknown) => new NextRequest(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const params = (jobId: string) => ({ params: Promise.resolve({ jobId }) });

beforeEach(() => {
  staff = "user_staff";
  createPhotoEstimate.mockReset().mockResolvedValue({ estimate_id: "est-1", review_id: "rev-1", photos: [], lines: [], notes: "", model: "none" });
  db.jobs = [{ id: JOB, photo_upload_token_hash: createHash("sha256").update(TOKEN).digest("hex"), photo_upload_expires_at: new Date(Date.now() + 3_600_000).toISOString() }];
  db.job_photos = [{ job_id: JOB, path: `jobs/${JOB}/a.jpg` }, { job_id: JOB, path: `jobs/${JOB}/b.jpg` }];
  db.estimates = []; db.photo_reviews = [];
});

describe("customer photos -> automatic draft estimate", () => {
  it("creates a draft estimate from the job's photos once the customer's uploads finish", async () => {
    const response = await complete(post("http://x/api/jobs/" + JOB + "/photos/complete", { token: TOKEN }), params(JOB));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true }); // the customer never sees the estimate
    expect(createPhotoEstimate).toHaveBeenCalledWith(expect.anything(), {
      jobId: JOB, photoPaths: [`jobs/${JOB}/a.jpg`, `jobs/${JOB}/b.jpg`], createdBy: "customer-intake"
    });
  });

  it("does not create a second automatic estimate for the same work order", async () => {
    db.estimates = [{ id: "est-0", job_id: JOB, source: "photos" }];
    await complete(post("http://x", { token: TOKEN }), params(JOB));
    expect(createPhotoEstimate).not.toHaveBeenCalled();
  });

  it("rejects a wrong or expired token", async () => {
    expect((await complete(post("http://x", { token: "nope" }), params(JOB))).status).toBe(403);
    db.jobs[0].photo_upload_expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await complete(post("http://x", { token: TOKEN }), params(JOB))).status).toBe(403);
    expect(createPhotoEstimate).not.toHaveBeenCalled();
  });

  it("still acknowledges the customer if the automatic estimate fails", async () => {
    createPhotoEstimate.mockRejectedValueOnce(new Error("estimate_create_failed"));
    const response = await complete(post("http://x", { token: TOKEN }), params(JOB));
    expect(response.status).toBe(200);
  });
});

describe("staff photos -> estimate id to open", () => {
  it("creates an estimate from a work order's photos and returns its id", async () => {
    const response = await analyze(post("http://x/api/estimates/analyze", { job_id: JOB }));
    expect(response.status).toBe(201);
    expect((await response.json()).estimate_id).toBe("est-1");
  });

  it("is staff-only", async () => {
    staff = null;
    expect((await analyze(post("http://x", { job_id: JOB }))).status).toBe(403);
  });

  it("reports when no photos reached storage", async () => {
    createPhotoEstimate.mockRejectedValueOnce(new Error("no_photos_uploaded"));
    expect((await analyze(post("http://x", { job_id: JOB }))).status).toBe(409);
  });
});
