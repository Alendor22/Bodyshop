import { describe, expect, it } from "vitest";
import { calculateEstimate, type EstimateLine, type RateCard } from "@/src/lib/estimate-pricing";

const rates: RateCard = {
  body_rate: 50, mechanical_rate: 55, paint_rate: 0, tax_rate: 0.06625, storage_daily: 170, documentation_fee: 150,
  storage_taxable: true, documentation_fee_taxable: false
};
const line = (overrides: Partial<EstimateLine>): EstimateLine => ({
  description: "x", kind: "part", units: 1, unit_price: 0, taxable: true,
  price_source: "Vendor quote", source_reference: "Q-1", confidence: "high", ...overrides
});

describe("estimate pricing", () => {
  it("prices labor from the rate card and parts from their sourced price", () => {
    const result = calculateEstimate([line({ kind: "body", units: 2.5 }), line({ kind: "part", unit_price: 189.99 })], rates);
    expect(result.lines.map((l) => l.amount)).toEqual([125, 189.99]);
    expect(result.subtotal).toBe(464.99); // lines + $150 documentation
    expect(result.taxable_subtotal).toBe(314.99); // documentation untaxed by default
    expect(result.tax).toBe(20.87);
    expect(result.total).toBe(485.86);
  });

  it("taxes storage only when configured", () => {
    const taxed = calculateEstimate([line({ unit_price: 100 })], rates, 2);
    const untaxed = calculateEstimate([line({ unit_price: 100 })], { ...rates, storage_taxable: false }, 2);
    expect(taxed.storage).toBe(340);
    expect(taxed.tax).toBe(29.15);
    expect(untaxed.tax).toBe(6.63);
  });

  it("flags unsourced, unreferenced, unverified, or unpriced lines for review", () => {
    expect(calculateEstimate([line({ unit_price: 10 })], rates).needs_review).toBe(false);
    expect(calculateEstimate([line({ unit_price: 10, price_source: "" })], rates).needs_review).toBe(true);
    expect(calculateEstimate([line({ unit_price: 10, source_reference: null })], rates).needs_review).toBe(true);
    expect(calculateEstimate([line({ unit_price: 10, confidence: "low" })], rates).needs_review).toBe(true);
    expect(calculateEstimate([line({ unit_price: 0 })], rates).needs_review).toBe(true);
  });
});
