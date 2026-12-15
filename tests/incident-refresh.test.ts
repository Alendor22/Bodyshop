import { beforeEach, describe, expect, it, vi } from "vitest";

const ingest = vi.fn();
let lastSeen: string | null = null;
vi.mock("@/src/lib/staff-auth", () => ({ requireStaff: vi.fn(async () => "user_staff") }));
vi.mock("@/src/lib/incident-ingest", () => ({
  runIncidentIngest: (...args: unknown[]) => ingest(...args),
  lastFeedPull: async () => lastSeen
}));
vi.mock("@/src/lib/supabase", () => ({ getSupabase: () => ({}) }));

describe("staff incident refresh", () => {
  beforeEach(() => { ingest.mockReset(); ingest.mockResolvedValue({ received: 3, summarized: 1, stored: 3 }); });

  it("pulls the live feed when the last pull is stale", async () => {
    lastSeen = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { POST } = await import("@/app/api/incidents/refresh/route");
    const body = await (await POST()).json();
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ received: 3, skipped: false });
  });

  it("skips the pull when the feed was checked under two minutes ago", async () => {
    lastSeen = new Date(Date.now() - 30 * 1000).toISOString();
    const { POST } = await import("@/app/api/incidents/refresh/route");
    const body = await (await POST()).json();
    expect(ingest).not.toHaveBeenCalled();
    expect(body.skipped).toBe(true);
  });

  it("records a successful check even when NJ511 has nothing nearby", async () => {
    vi.resetModules();
    vi.doUnmock("@/src/lib/incident-ingest");
    vi.doMock("@/src/lib/incident-feed", () => ({ getNearbyIncidents: async () => [] }));
    const upsert = vi.fn(async () => ({ error: null }));
    const { runIncidentIngest } = await import("@/src/lib/incident-ingest");
    const result = await runIncidentIngest({ from: (table: string) => { expect(table).toBe("feed_status"); return { upsert }; } } as never);
    expect(result).toEqual({ received: 0, summarized: 0, stored: 0 });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ feed: "nj511", last_received: 0 }), { onConflict: "feed" });
  });
});

