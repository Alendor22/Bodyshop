export type EstimateLine = {
  description: string;
  kind: "body" | "mechanical" | "paint" | "part" | "material" | "fee";
  units: number;
  unit_price: number;
  taxable: boolean;
  price_source: string;
  source_reference?: string | null;
  source_checked_at?: string | null;
  confidence: "high" | "medium" | "low";
};

export type RateCard = {
  body_rate: number;
  mechanical_rate: number;
  paint_rate: number;
  tax_rate: number;
  storage_daily: number;
  documentation_fee: number;
};

export function calculateEstimate(lines: EstimateLine[], rates: RateCard, storageDays = 0) {
  const pricedLines = lines.map((line) => {
    const rate = line.kind === "body" ? rates.body_rate
      : line.kind === "mechanical" ? rates.mechanical_rate
      : line.kind === "paint" && line.unit_price <= 0 ? rates.paint_rate
      : line.unit_price;
    const amount = Math.round(Math.max(0, line.units) * Math.max(0, rate) * 100) / 100;
    return { ...line, unit_price: rate, amount };
  });
  const storage = Math.round(Math.max(0, storageDays) * rates.storage_daily * 100) / 100;
  const documentation = Math.round(rates.documentation_fee * 100) / 100;
  const subtotal = pricedLines.reduce((sum, line) => sum + line.amount, 0) + storage + documentation;
  const taxableSubtotal = pricedLines.filter((line) => line.taxable).reduce((sum, line) => sum + line.amount, 0) + storage + documentation;
  const tax = Math.round(taxableSubtotal * rates.tax_rate * 100) / 100;
  return {
    lines: pricedLines,
    storage,
    documentation,
    subtotal: Math.round(subtotal * 100) / 100,
    tax,
    total: Math.round((subtotal + tax) * 100) / 100,
    needs_review: pricedLines.some((line) => line.confidence !== "high" || !line.price_source || line.unit_price <= 0)
  };
}

export const defaultRateCard: RateCard = {
  body_rate: Number(process.env.SHOP_BODY_RATE || 50),
  mechanical_rate: Number(process.env.SHOP_MECHANICAL_RATE || 55),
  paint_rate: Number(process.env.SHOP_PAINT_RATE || 0),
  tax_rate: Number(process.env.SHOP_TAX_RATE || 0.06625),
  storage_daily: Number(process.env.SHOP_STORAGE_DAILY || 170),
  documentation_fee: Number(process.env.SHOP_DOCUMENTATION_FEE || 150)
};
