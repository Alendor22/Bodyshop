import { describe, expect, it } from "vitest";
import { needsPrice, sourceLink, withPartNumber } from "@/components/estimate-builder";
import { calculateEstimate, defaultRateCard } from "@/src/lib/estimate-pricing";

describe("adding compared prices to an estimate", () => {
  it("knows which part lines still need a price", () => {
    expect(needsPrice({ kind: "part", unit_price: 0, price_source: "Price required" })).toBe(true);
    expect(needsPrice({ kind: "part", unit_price: 660.25, price_source: "Infiniti OEM Parts Online" })).toBe(false);
    expect(needsPrice({ kind: "body", unit_price: 0, price_source: "Precise Line shop rate card" })).toBe(false);
  });

  it("carries the chosen candidate's part number onto the line", () => {
    const line = withPartNumber({ selected_candidate_id: "ref:1", part_number: null,
      candidates: [{ candidate_id: "ref:1", part_number: "26060-5CH0A" } as never] });
    expect(line.part_number).toBe("26060-5CH0A");
    expect(withPartNumber({ selected_candidate_id: null, part_number: null, candidates: [] }).part_number).toBeNull();
  });

  it("keeps the part number when the estimate is totalled and saved", () => {
    const totals = calculateEstimate([{ line_id: "a", description: "Replace front fender left", kind: "part", part_number: "F3101-5CAAA",
      units: 1, unit_price: 488.73, taxable: true, price_source: "InfinitiPartsDeal.com", confidence: "medium" }], defaultRateCard, 0);
    expect(totals.lines[0]).toMatchObject({ part_number: "F3101-5CAAA", amount: 488.73 });
  });

  it("links only valid web addresses and shows other references as text", () => {
    expect(sourceLink("https://www.infinitipartsdeal.com/parts/x.html")).toEqual({ href: "https://www.infinitipartsdeal.com/parts/x.html", label: "www.infinitipartsdeal.com" });
    expect(sourceLink("http://")).toBeNull();
    expect(sourceLink("Quote #4471, page 2")).toBeNull();
    expect(sourceLink("javascript:alert(1)")).toBeNull();
    expect(sourceLink(null)).toBeNull();
  });
});

