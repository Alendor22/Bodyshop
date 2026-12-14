import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Minimal in-memory stand-in for the Supabase query builder used by POST /api/jobs.
type Row = Record<string, unknown>;
const db: { shops: Row[]; jobs: Row[]; assignments: Row[] } = { shops: [], jobs: [], assignments: [] };

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let headCount = false;
  let pendingInsert: Row | Row[] | null = null;
  const builder: Record<string, unknown> = {
    select(_columns: string, options?: { count?: string; head?: boolean }) { headCount = Boolean(options?.head); return builder; },
    eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return builder; },
    gte(column: string, value: string) { filters.push((row) => String(row[column]) >= value); return builder; },
    insert(values: Row | Row[]) { pendingInsert = values; return builder; },
    single() { return builder; },
    then(resolve: (value: unknown) => void) {
      const rows = table === "cooperative_shops" ? db.shops : table === "jobs" ? db.jobs : db.assignments;
      if (pendingInsert) {
        const inserted = (Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert]).map((row) => ({ id: "job-" + (rows.length + 1), created_at: new Date().toISOString(), ...row }));
        rows.push(...inserted);
        return resolve({ data: inserted[0], error: null });
      }
      const matched = rows.filter((row) => filters.every((filter) => filter(row)));
      return resolve(headCount ? { count: matched.length, error: null } : { data: matched, error: null });
    }
  };
  return builder;
}

vi.mock("@/src/lib/supabase", () => ({ getSupabase: () => ({ from: query }) }));
vi.mock("@/src/lib/staff-auth", () => ({ requireStaff: async () => null }));

const { POST } = await import("@/app/api/jobs/route");

const request = (body: Row) => new NextRequest("http://localhost/api/jobs", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
});
const collisionRequest = (overrides: Row = {}) => ({
  customer_name: "Test Driver", phone: "(973) 555-0100", vehicle_summary: "2019 Honda Accord",
  service_type: "collision", pickup_zip: "07105", request_notes: "Rear-ended on Ferry St", share_with_cooperative: true, ...overrides
});

beforeEach(() => {
  db.jobs = []; db.assignments = [];
  db.shops = [
    { id: "hub", name: "Precise Line 1 Auto Body", is_hub: true, active: true, service_types: ["collision", "tow"], coverage_zips: ["07105"], open_jobs: 0, capacity: 100, priority: 100 },
    { id: "p1", name: "Ironbound Collision", is_hub: false, active: true, service_types: ["collision"], coverage_zips: ["07105"], open_jobs: 1, capacity: 4, priority: 5 }
  ];
});

describe("POST /api/jobs collision auto-routing", () => {
  it("accepts a real ZIP (regression: the regex previously rejected every ZIP)", async () => {
    const response = await POST(request(collisionRequest()));
    expect(response.status).toBe(201);
  });

  it("routes a collision to the matching partner and logs the assignment", async () => {
    const response = await POST(request(collisionRequest()));
    const body = await response.json();
    expect(body.job).toMatchObject({ status: "pending_partner_acceptance", assigned_shop_name: "Ironbound Collision" });
    expect(typeof body.photo_upload_token).toBe("string");
    expect(db.jobs[0]).toMatchObject({ assigned_shop_id: "p1", phone: "9735550100", share_with_cooperative: true });
    expect(db.jobs[0].photo_upload_token_hash).not.toBe(body.photo_upload_token);
    expect(db.assignments[0]).toMatchObject({ assigned_shop_id: "p1", assignment_type: "automatic_partner_match" });
  });

  it("keeps a collision at the hub when the only partner is full", async () => {
    db.shops[1].open_jobs = 4;
    const body = await (await POST(request(collisionRequest()))).json();
    expect(body.job).toMatchObject({ status: "hub_queue", assigned_shop_name: "Precise Line 1 Auto Body" });
    expect(db.assignments[0]).toMatchObject({ assigned_shop_id: "hub", assignment_type: "central_hub_fallback" });
  });

  it("keeps a collision outside partner coverage at the hub", async () => {
    const body = await (await POST(request(collisionRequest({ pickup_zip: "07102" })))).json();
    expect(body.job.status).toBe("hub_queue");
  });

  it("rejects requests without customer consent", async () => {
    const response = await POST(request(collisionRequest({ share_with_cooperative: false })));
    expect(response.status).toBe(400);
    expect(db.jobs).toHaveLength(0);
  });

  it("rejects malformed ZIPs", async () => {
    for (const zip of ["7105", "07105-1234", "ABCDE", "\\ddddd"]) {
      expect((await POST(request(collisionRequest({ pickup_zip: zip })))).status).toBe(400);
    }
  });

  it("rejects bot submissions that fill the honeypot", async () => {
    expect((await POST(request(collisionRequest({ website: "http://spam.example" })))).status).toBe(400);
  });

  it("throttles repeat requests from the same phone", async () => {
    for (let i = 0; i < 3; i++) expect((await POST(request(collisionRequest()))).status).toBe(201);
    const blocked = await POST(request(collisionRequest({ phone: "973-555-0100" })));
    expect(blocked.status).toBe(429);
  });

  it("returns 503 when no central hub is configured", async () => {
    db.shops = db.shops.filter((row) => !row.is_hub);
    expect((await POST(request(collisionRequest()))).status).toBe(503);
  });
});
