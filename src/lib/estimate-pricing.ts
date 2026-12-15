export type EstimateKind = "body" | "mechanical" | "paint" | "part" | "material" | "fee";
export type PriceCandidate = {
  candidate_id: string;
  line_id: string;
  description: string;
  part_number: string | null;
  unit_price: number | null;
  labor_hours: number | null;
  source: string;
  source_reference: string;
  checked_at: string;
  confidence: "high" | "medium" | "low";
  match_quality: "exact" | "likely" | "weak";
  is_compatible: boolean;
  available: boolean | null;
};
export type EstimateLine = {
  line_id?: string;
  description: string;
  kind: EstimateKind;
  part_number?: string | null;
  units: number;
  unit_price: number;
  taxable: boolean;
  price_source: string;
  source_reference?: string | null;
  source_checked_at?: string | null;
  confidence: "high" | "medium" | "low";
  selected_candidate_id?: string | null;
  candidates?: PriceCandidate[];
  selection_method?: "hf_model" | "deterministic" | "shop_rate_card" | "manual";
};
export type RateCard = {
  body_rate: number;
  mechanical_rate: number;
  paint_rate: number;
  tax_rate: number;
  storage_daily: number;
  documentation_fee: number;
  storage_taxable: boolean;
  documentation_fee_taxable: boolean;
};

function envBoolean(name: string, fallback: boolean) {
  const value = process.env[name];
  return value === undefined ? fallback : value.toLowerCase() === "true";
}

export function calculateEstimate(lines: EstimateLine[], rates: RateCard, storageDays = 0) {
  const pricedLines = lines.map((line) => {
    const laborRate = line.kind === "body" ? rates.body_rate
      : line.kind === "mechanical" ? rates.mechanical_rate
      : line.kind === "paint" ? rates.paint_rate
      : null;
    const unitPrice = laborRate === null ? line.unit_price : laborRate;
    const amount = Math.round(Math.max(0, line.units) * Math.max(0, unitPrice) * 100) / 100;
    return { ...line, unit_price: unitPrice, amount };
  });
  const storage = Math.round(Math.max(0, storageDays) * rates.storage_daily * 100) / 100;
  const documentation = Math.round(Math.max(0, rates.documentation_fee) * 100) / 100;
  const subtotal = pricedLines.reduce((sum, line) => sum + line.amount, 0) + storage + documentation;
  const taxableSubtotal =
    pricedLines.filter((line) => line.taxable).reduce((sum, line) => sum + line.amount, 0) +
    (rates.storage_taxable ? storage : 0) +
    (rates.documentation_fee_taxable ? documentation : 0);
  const tax = Math.round(taxableSubtotal * rates.tax_rate * 100) / 100;
  const needsReview = pricedLines.some((line) =>
    line.confidence !== "high" ||
    !line.price_source ||
    !line.source_reference ||
    line.unit_price <= 0 ||
    (line.candidates?.length && !line.selected_candidate_id)
  );
  return {
    lines: pricedLines,
    storage,
    documentation,
    subtotal: Math.round(subtotal * 100) / 100,
    taxable_subtotal: Math.round(taxableSubtotal * 100) / 100,
    tax,
    total: Math.round((subtotal + tax) * 100) / 100,
    needs_review: needsReview
  };
}

export const defaultRateCard: RateCard = {
  body_rate: Number(process.env.SHOP_BODY_RATE || 50),
  mechanical_rate: Number(process.env.SHOP_MECHANICAL_RATE || 55),
  paint_rate: Number(process.env.SHOP_PAINT_RATE || 0),
  tax_rate: Number(process.env.SHOP_TAX_RATE || 0.06625),
  storage_daily: Number(process.env.SHOP_STORAGE_DAILY || 170),
  documentation_fee: Number(process.env.SHOP_DOCUMENTATION_FEE || 150),
  storage_taxable: envBoolean("SHOP_STORAGE_TAXABLE", true),
  documentation_fee_taxable: envBoolean("SHOP_DOCUMENTATION_FEE_TAXABLE", false)
};
