import { describe, expect, it } from "vitest";
import { choosePartner, routeDisposition, type CooperativeShop } from "@/src/lib/cooperative-routing";

const shop = (overrides: Partial<CooperativeShop>): CooperativeShop => ({
  id: overrides.name || "shop", name: "Shop", is_hub: false, active: true,
  service_types: ["collision"], coverage_zips: ["07105"], open_jobs: 0, capacity: 5, priority: 0,
  ...overrides
});
const hub = shop({ id: "hub", name: "Precise Line 1 Auto Body", is_hub: true, service_types: ["collision", "mechanical", "glass", "paint", "tow"], capacity: 100, priority: 100 });
const collision = { service_type: "collision", pickup_zip: "07105" };

describe("collision auto-routing", () => {
  it("sends a collision in a covered ZIP to the matching partner, never the hub", () => {
    const partner = shop({ name: "Ironbound Collision" });
    expect(choosePartner(collision, [hub, partner])?.name).toBe("Ironbound Collision");
  });

  it("falls back to the hub queue when no partner matches", () => {
    expect(choosePartner(collision, [hub])).toBeNull();
    expect(routeDisposition(null)).toEqual({ status: "hub_queue", reason: expect.stringMatching(/central shop/) });
  });

  it("marks a partner match as pending partner acceptance", () => {
    expect(routeDisposition(shop({})).status).toBe("pending_partner_acceptance");
  });

  it("skips partners that don't offer collision work", () => {
    const glassOnly = shop({ name: "Glass Pro", service_types: ["glass"] });
    expect(choosePartner(collision, [hub, glassOnly])).toBeNull();
  });

  it("skips partners that don't cover the ZIP, but honors a * wildcard", () => {
    const elsewhere = shop({ name: "Elizabeth Body", coverage_zips: ["07201"] });
    const anywhere = shop({ name: "Statewide Body", coverage_zips: ["*"] });
    expect(choosePartner(collision, [elsewhere])).toBeNull();
    expect(choosePartner(collision, [elsewhere, anywhere])?.name).toBe("Statewide Body");
  });

  it("trims whitespace around the ZIP", () => {
    expect(choosePartner({ service_type: "collision", pickup_zip: " 07105 " }, [shop({ name: "A" })])?.name).toBe("A");
  });

  it("skips inactive partners", () => {
    expect(choosePartner(collision, [shop({ name: "Closed", active: false })])).toBeNull();
  });

  it("skips partners at or over capacity, and zero-capacity partners", () => {
    const full = shop({ name: "Full", open_jobs: 5, capacity: 5 });
    const over = shop({ name: "Over", open_jobs: 7, capacity: 5 });
    const none = shop({ name: "None", open_jobs: 0, capacity: 0 });
    expect(choosePartner(collision, [full, over, none])).toBeNull();
  });

  it("prefers the least-utilized partner over raw open job count", () => {
    const small = shop({ name: "Small", open_jobs: 2, capacity: 4 });   // 50%
    const large = shop({ name: "Large", open_jobs: 6, capacity: 20 });  // 30%
    expect(choosePartner(collision, [small, large])?.name).toBe("Large");
  });

  it("breaks utilization ties by priority, then by name", () => {
    const low = shop({ name: "Bravo", priority: 1 });
    const high = shop({ name: "Charlie", priority: 9 });
    const alsoHigh = shop({ name: "Alpha", priority: 9 });
    expect(choosePartner(collision, [low, high])?.name).toBe("Charlie");
    expect(choosePartner(collision, [low, high, alsoHigh])?.name).toBe("Alpha");
  });

  it("is deterministic regardless of directory order", () => {
    const shops = [shop({ name: "A", open_jobs: 3 }), shop({ name: "B", open_jobs: 1 }), shop({ name: "C", open_jobs: 1, priority: 2 })];
    const picks = new Set([shops, [...shops].reverse(), [shops[1], shops[2], shops[0]]].map((order) => choosePartner(collision, order)?.name));
    expect([...picks]).toEqual(["C"]);
  });

  it("does not mutate the shop directory", () => {
    const shops = [shop({ name: "B", open_jobs: 4 }), shop({ name: "A" })];
    const snapshot = JSON.stringify(shops);
    choosePartner(collision, shops);
    expect(JSON.stringify(shops)).toBe(snapshot);
  });
});
