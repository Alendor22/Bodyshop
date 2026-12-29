import { describe, expect, it } from "vitest";
import { isPartSourceLine, partSourceLinks } from "./part-source-links";

describe("part source links", () => {
  it("builds a vehicle-specific search without a VIN", () => {
    const links = partSourceLinks({ year: "2017", make: "Infiniti", model: "Q60" }, "Replace right headlight");
    expect(new URL(links.ebay).searchParams.get("_nkw")).toBe("2017 Infiniti Q60 right headlight");
    expect(links.recycler).toBe("https://www.car-part.com/");
  });
  it("uses a supplied part number and encodes special characters", () => {
    const links = partSourceLinks({ make: "Infiniti", model: "Q60" }, "Headlight", "123-ABC");
    expect(new URL(links.ebay).searchParams.get("_nkw")).toBe("123-ABC Infiniti Q60");
  });
  it("shows sourcing for parts and replacement operations", () => {
    expect(isPartSourceLine("part", "Headlight")).toBe(true);
    expect(isPartSourceLine("body", "Replace front bumper")).toBe(true);
    expect(isPartSourceLine("paint", "Refinish hood")).toBe(false);
    expect(isPartSourceLine("body", "Repair fender")).toBe(false);
  });
});
