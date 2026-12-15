import { describe, expect, it } from "vitest";
import { matchReferencePrices, partKeyFor, sideFor, type ReferencePriceRow } from "@/src/lib/pricebook";
import { vehicleFromEstimate } from "@/components/estimate-builder";

const row = (over: Partial<ReferencePriceRow>): ReferencePriceRow => ({
  id: "r1", make: "Infiniti", model: "Q60", year_from: 2017, year_to: 2022, part_key: "headlight", side: "left", position: null,
  description: "Headlamp assembly, left (OEM)", part_number: "26060-5CH0A", unit_price: "1249.08", condition: "new_oem",
  source: "InfinitiPartsDeal.com", source_reference: "https://www.infinitipartsdeal.com/oem-2017-infiniti-q60-headlight.html",
  checked_at: "2026-12-15T03:40:00Z", notes: "w/o adaptive", ...over
});
const vehicle = { year: 2017, make: "infiniti", model: "q60" };

describe("reference price list", () => {
  it("reads the part and side from a photo-review line", () => {
    expect(partKeyFor("Replace front headlight assembly left")).toBe("headlight");
    expect(partKeyFor("Replace front bumper cover")).toBe("bumper_cover");
    expect(partKeyFor("Replace front grille")).toBe("grille");
    expect(partKeyFor("Refinish hood")).toBe("hood");
    expect(sideFor("Replace front fender left")).toBe("left");
    expect(sideFor("RH mirror")).toBe("right");
    expect(sideFor("Replace front grille")).toBeNull();
  });

  it("matches vehicle, year range, part and side as a likely, compatible candidate", () => {
    const rows = [row({}), row({ id: "r2", side: "right" }), row({ id: "r3", year_from: 2019 }), row({ id: "r4", model: "Q50" })];
    const found = matchReferencePrices({ vehicle, lines: [{ line_id: "photo-2", kind: "part", description: "Replace front headlight assembly left", quantity: 1 }] }, rows);
    expect(found.map((c) => c.candidate_id)).toEqual(["ref:r1"]);
    expect(found[0]).toMatchObject({ unit_price: 1249.08, match_quality: "likely", is_compatible: true, confidence: "medium", source: "InfinitiPartsDeal.com" });
  });

  it("treats a matching part number as exact and a different one as no match", () => {
    const rows = [row({})];
    const exact = matchReferencePrices({ vehicle, lines: [{ line_id: "a", kind: "part", description: "Headlight left", quantity: 1, part_number: "260605ch0a" }] }, rows);
    expect(exact[0]).toMatchObject({ match_quality: "exact", confidence: "high" });
    expect(matchReferencePrices({ vehicle, lines: [{ line_id: "a", kind: "part", description: "Headlight left", quantity: 1, part_number: "26060-5CH1A" }] }, rows)).toEqual([]);
  });

  it("never prices labor or paint lines, or lines without a full vehicle", () => {
    const rows = [row({ part_key: "hood", side: null })];
    expect(matchReferencePrices({ vehicle, lines: [{ line_id: "a", kind: "paint", description: "Refinish hood", quantity: 1 }] }, rows)).toEqual([]);
    expect(matchReferencePrices({ vehicle: { make: "Infiniti", model: "Q60" }, lines: [{ line_id: "a", kind: "part", description: "Hood", quantity: 1 }] }, rows)).toEqual([]);
  });

  it("fills year, make and model from a photo estimate's vehicle summary", () => {
    expect(vehicleFromEstimate({ summary: "2017 Infiniti Q60" })).toEqual({ year: "2017", make: "Infiniti", model: "Q60", trim: "", vin: "" });
    expect(vehicleFromEstimate({ year: "2020", make: "Honda", model: "Civic", summary: "2017 Infiniti Q60" })).toMatchObject({ year: "2020", make: "Honda" });
  });

  it("keeps front and rear apart and leaves assembly pieces for manual pricing", () => {
    const rows = [row({ id: "front-cover", part_key: "bumper_cover", side: null, position: "front" })];
    const line = (description: string) => ({ vehicle, lines: [{ line_id: "a", kind: "part" as const, description, quantity: 1 }] });
    expect(matchReferencePrices(line("Replace rear bumper cover"), rows)).toEqual([]);
    expect(matchReferencePrices(line("Replace front bumper cover"), rows)).toHaveLength(1);
    expect(matchReferencePrices(line("Replace bumper cover"), rows)).toHaveLength(1);
    expect(partKeyFor("Replace front bumper bracket")).toBeNull();
    expect(partKeyFor("Replace bumper reinforcement")).toBeNull();
    expect(partKeyFor("Replace lower grille")).toBeNull();
    expect(partKeyFor("Replace front bumper grille")).toBe("grille");
    expect(partKeyFor("Replace headlight bulb")).toBeNull();
  });

  it("prices every part line from the Q60 photo review", () => {
    const rows = [
      row({ id: "bc", part_key: "bumper_cover", side: null, position: "front" }),
      row({ id: "hl", part_key: "headlight", side: "left", position: "front" }),
      row({ id: "fd", part_key: "fender", side: "left", position: "front" }),
      row({ id: "gr", part_key: "grille", side: null, position: "front", year_to: 2018 })
    ];
    const lines = ["Replace front bumper cover", "Replace front headlight assembly left", "Replace front fender left", "Replace front grille"]
      .map((description, index) => ({ line_id: "photo-" + index, kind: "part" as const, description, quantity: 1 }));
    const found = matchReferencePrices({ vehicle: { year: 2017, make: "Infiniti", model: "Q60" }, lines }, rows);
    expect(found.map((c) => c.candidate_id)).toEqual(["ref:bc", "ref:hl", "ref:fd", "ref:gr"]);
  });
});

