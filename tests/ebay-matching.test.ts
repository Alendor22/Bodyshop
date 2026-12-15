import { describe, expect, it } from "vitest";
import { searchablePart, titleFitsLine, wordIn } from "@/src/lib/pricebook";

const q60 = { year: 2017, make: "Infiniti", model: "Q60" };

describe("eBay matching without part numbers", () => {
  it("searches for the part, not the repair verb", () => {
    expect(searchablePart("Replace front headlight assembly left")).toBe("front headlight assembly left");
    expect(searchablePart("R&I front bumper cover")).toBe("front bumper cover");
  });

  it("accepts listings for this vehicle, year range, part and side", () => {
    expect(titleFitsLine("2017-2022 Infiniti Q60 Left Driver LED Headlight Assembly OEM", q60, "Replace front headlight assembly left")).toBe(true);
    expect(titleFitsLine("17-22 INFINITI Q60 FRONT BUMPER COVER w/ Sensor Holes", q60, "Replace front bumper cover")).toBe(true);
    expect(titleFitsLine("2017 2018 Infiniti Q60 Front Grille with Camera Hole", q60, "Replace front grille")).toBe(true);
    expect(titleFitsLine("OEM 2017-2023 Infiniti Q60 Coupe Front Left Driver Fender", q60, "Replace front fender left")).toBe(true);
  });

  it("rejects the wrong vehicle, years, side, position, or a piece of the assembly", () => {
    expect(titleFitsLine("2017-2022 Infiniti Q50 Left Headlight Assembly", q60, "Replace front headlight assembly left")).toBe(false);
    expect(titleFitsLine("2019-2022 Infiniti Q60 Left Headlight Assembly", q60, "Replace front headlight assembly left")).toBe(false);
    expect(titleFitsLine("Infiniti Q60 Left Headlight Assembly", q60, "Replace front headlight assembly left")).toBe(false);
    expect(titleFitsLine("2017-2022 Infiniti Q60 Right Passenger Headlight", q60, "Replace front headlight assembly left")).toBe(false);
    expect(titleFitsLine("2017-2022 Infiniti Q60 Rear Bumper Cover", q60, "Replace front bumper cover")).toBe(false);
    expect(titleFitsLine("2017-2022 Infiniti Q60 Front Bumper Reinforcement Impact Bar", q60, "Replace front bumper cover")).toBe(false);
    expect(titleFitsLine("2017-2022 Infiniti Q60 Left Headlight Ballast Module", q60, "Replace front headlight assembly left")).toBe(false);
    expect(titleFitsLine("2017-2022 Infiniti Q60 Front Bumper Cover with Grille", q60, "Replace front grille")).toBe(false);
    expect(titleFitsLine("2017-2022 Infiniti Q60 Front Left Fog Light Lamp", q60, "Replace front headlight assembly left")).toBe(false);
  });
});

describe("listing title review findings", () => {
  it("rejects pieces sold on their own", () => {
    expect(titleFitsLine("2017 Infiniti Q60 Left Headlight Lens", q60, "Replace front headlight assembly left")).toBe(false);
    expect(titleFitsLine("2017 Infiniti Q60 Left Mirror Glass", q60, "Replace left mirror")).toBe(false);
    expect(titleFitsLine("2017 Infiniti Q60 Left Door Handle", q60, "Replace left door")).toBe(false);
    expect(titleFitsLine("2017 Infiniti Q60 Left Side Mirror Assembly", q60, "Replace left mirror")).toBe(true);
    expect(titleFitsLine("17-22 INFINITI Q60 FRONT BUMPER COVER w/ Sensor Holes", q60, "Replace front bumper cover")).toBe(true);
  });

  it("matches makes and models on word boundaries", () => {
    expect(wordIn("2017 Honda Civic Left Headlight Assembly Fits", "Fit")).toBe(false);
    expect(wordIn("2017 Honda Fit Left Headlight", "Fit")).toBe(true);
    expect(wordIn("2017-2022 Infiniti Q 60 Headlight", "Q60")).toBe(true);
    expect(wordIn("2017-2022 Infiniti Q-60 Headlight", "Q60")).toBe(true);
    expect(wordIn("Infiniti Q600 Headlight", "Q60")).toBe(false);
    expect(wordIn("2020 Land Rover Range Rover Sport Headlight", "Range Rover")).toBe(true);
    expect(titleFitsLine("2017 Honda Civic Left Headlight Assembly Fits", { year: 2017, make: "Honda", model: "Fit" }, "Replace front headlight assembly left")).toBe(false);
  });
});

describe("eBay alongside the reference price list", () => {
  it("still returns reference prices when eBay fails", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    process.env.EBAY_CLIENT_ID = "id"; process.env.EBAY_CLIENT_SECRET = "secret";
    vi.doMock("@/src/lib/supabase", () => ({ getSupabase: () => ({
      from: () => ({ select: () => ({ eq: () => ({ ilike: () => ({ ilike: () => ({ limit: async () => ({ data: [{
        id: "r1", make: "Infiniti", model: "Q60", year_from: 2017, year_to: 2022, part_key: "fender", side: "left", position: "front",
        description: "Front fender, left", part_number: "F3101-5CAAA", unit_price: 488.73, condition: "new_oem",
        source: "InfinitiPartsDeal.com", source_reference: "https://www.infinitipartsdeal.com/x", checked_at: "2026-12-15T03:40:00Z", notes: null
      }], error: null }) }) }) }) }) })
    }) }));
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response("disabled", { status: 401 })) as typeof fetch;
    try {
      const { comparePricebook } = await import("@/src/lib/pricebook");
      const result = await comparePricebook({ vehicle: q60, lines: [{ line_id: "a", kind: "part", description: "Replace front fender left", quantity: 1 }] });
      expect(result.provider).toBe("Reference price list · eBay unavailable");
      expect(result.candidates.map((c) => c.unit_price)).toEqual([488.73]);
    } finally {
      globalThis.fetch = realFetch; delete process.env.EBAY_CLIENT_ID; delete process.env.EBAY_CLIENT_SECRET;
    }
  });
});
