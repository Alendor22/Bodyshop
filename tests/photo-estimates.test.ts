import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = { jobs: [], job_photos: [], estimates: [], photo_reviews: [] };
const createPhotoEstimate = vi.fn();

let nextId = 1;
function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let op: { kind: "insert" | "update" | "delete"; values?: Row } | null = null;
  const run = () => {
    const rows = db[table] || (db[table] = []);
    if (op?.kind === "insert") {
      const row: Row = { id: `est-${nextId++}`, ...op.values };
      if (table === "estimates" && row.source === "customer_photos" && rows.some((r) => r.job_id === row.job_id && r.source === "customer_photos")) {
        return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
      }
      rows.push(row);
      return { data: row, error: null };
    }
    const matched = rows.filter((row) => filters.every((f) => f(row)));
    if (op?.kind === "update") { matched.forEach((row) => Object.assign(row, op!.values)); return { data: matched[0] || null, error: null }; }
    if (op?.kind === "delete") { db[table] = rows.filter((row) => !matched.includes(row)); return { data: null, error: null }; }
    return { data: matched, error: null };
  };
  const builder: Record<string, unknown> = {
    insert(values: Row) { op = { kind: "insert", values }; return builder; },
    update(values: Row) { op = { kind: "update", values }; return builder; },
    delete() { op = { kind: "delete" }; return builder; },
    single() { return Promise.resolve(run()); },
    select() { return builder; },
    eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return builder; },
    order() { return builder; },
    limit() { return builder; },
    maybeSingle() {
      if (op) { const result = run(); return Promise.resolve({ ...result, data: Array.isArray(result.data) ? result.data[0] || null : result.data }); }
      return Promise.resolve({ data: (db[table] || []).find((row) => filters.every((f) => f(row))) || null, error: null });
    },
    then(resolve: (value: unknown) => void) { resolve(run()); }
  };
  return builder;
}

vi.mock("@/src/lib/supabase", () => ({ getSupabase: () => ({ from: query }) }));
vi.mock("@/src/lib/photo-estimate", () => ({ createPhotoEstimate: (...args: unknown[]) => createPhotoEstimate(...args) }));
let staff: string | null = "user_staff";
vi.mock("@/src/lib/staff-auth", () => ({ requireStaff: async () => staff }));

const complete = (await import("@/app/api/jobs/[jobId]/photos/complete/route")).POST;
const analyze = (await import("@/app/api/estimates/analyze/route")).POST;
const updateEstimate = (await import("@/app/api/estimates/[estimateId]/route")).PUT;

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
  nextId = 1;
});

describe("customer photos -> automatic draft estimate", () => {
  it("creates a draft estimate from the job's photos once the customer's uploads finish", async () => {
    const response = await complete(post("http://x/api/jobs/" + JOB + "/photos/complete", { token: TOKEN }), params(JOB));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true }); // the customer never sees the estimate
    expect(createPhotoEstimate).toHaveBeenCalledWith(expect.anything(), {
      jobId: JOB, photoPaths: [`jobs/${JOB}/a.jpg`, `jobs/${JOB}/b.jpg`], createdBy: "customer-intake",
      estimateId: "est-1", source: "customer_photos"
    });
  });

  it("runs the review only once when the completion call is repeated or overlaps", async () => {
    const calls = await Promise.all([1, 2, 3].map(() => complete(post("http://x", { token: TOKEN }), params(JOB))));
    expect(calls.every((response) => response.status === 200)).toBe(true);
    expect(createPhotoEstimate).toHaveBeenCalledTimes(1);
    expect(db.estimates.filter((row) => row.source === "customer_photos")).toHaveLength(1);
  });

  it("still lets staff create more estimates for the same work order", async () => {
    db.estimates = [{ id: "est-0", job_id: JOB, source: "photos" }];
    await complete(post("http://x", { token: TOKEN }), params(JOB));
    expect(createPhotoEstimate).toHaveBeenCalledTimes(1);
  });

  it("rejects a wrong or expired token", async () => {
    expect((await complete(post("http://x", { token: "nope" }), params(JOB))).status).toBe(403);
    db.jobs[0].photo_upload_expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await complete(post("http://x", { token: TOKEN }), params(JOB))).status).toBe(403);
    expect(createPhotoEstimate).not.toHaveBeenCalled();
  });

  it("still acknowledges the customer if the automatic estimate fails, and frees the claim for a retry", async () => {
    createPhotoEstimate.mockRejectedValueOnce(new Error("estimate_create_failed"));
    const response = await complete(post("http://x", { token: TOKEN }), params(JOB));
    expect(response.status).toBe(200);
    expect(db.estimates).toHaveLength(0);
    await complete(post("http://x", { token: TOKEN }), params(JOB));
    expect(createPhotoEstimate).toHaveBeenCalledTimes(2);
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

describe("saving an opened estimate", () => {
  const EST = "22222222-2222-4222-8222-222222222222";
  const OTHER_JOB = "33333333-3333-4333-8333-333333333333";
  const line = { line_id: "l1", description: "Rear bumper cover", kind: "part", units: 1, unit_price: 320, taxable: true,
    price_source: "Shop estimate", source_reference: "INV-1", confidence: "high" };
  const put = (body: unknown) => updateEstimate(new NextRequest("http://x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ estimateId: EST }) });

  beforeEach(() => {
    db.estimates = [{ id: EST, job_id: JOB, source: "photos", storage_days: 0 }];
    db.jobs.push({ id: OTHER_JOB });
  });

  it("moves the estimate to the work order chosen on the desk", async () => {
    const response = await put({ job_id: OTHER_JOB, lines: [line], storage_days: 2 });
    expect(response.status).toBe(200);
    expect(db.estimates[0]).toMatchObject({ job_id: OTHER_JOB, storage_days: 2 });
  });

  it("keeps the saved prices and storage days so reopening restores them", async () => {
    await put({ lines: [line], storage_days: 3 });
    expect(db.estimates[0]).toMatchObject({ job_id: JOB, storage_days: 3 });
    expect((db.estimates[0].lines as Array<Record<string, unknown>>)[0]).toMatchObject({ unit_price: 320, price_source: "Shop estimate", source_reference: "INV-1" });
  });

  it("rejects an unknown work order", async () => {
    const response = await put({ job_id: "44444444-4444-4444-8444-444444444444", lines: [line] });
    expect(response.status).toBe(404);
    expect(db.estimates[0].job_id).toBe(JOB);
  });
});
