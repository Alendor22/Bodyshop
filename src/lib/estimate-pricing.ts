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

export type CategoryTotal = { subtotal: number; tax: number; total: number };
export type EstimateBreakdown = { parts: CategoryTotal; paint_materials: CategoryTotal; labor: CategoryTotal; fees: CategoryTotal };
export type EstimateCategory = keyof EstimateBreakdown;

/** Which total a line rolls into: parts, paint & materials (refinish + materials), labor (body + mechanical) or fees. */
export function categoryFor(kind: EstimateKind): EstimateCategory {
  if (kind === "part") return "parts";
  if (kind === "paint" || kind === "material") return "paint_materials";
  if (kind === "body" || kind === "mechanical") return "labor";
  return "fees";
}

const cents = (value: number) => Math.round(value * 100) / 100;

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
  const storage = cents(Math.max(0, storageDays) * rates.storage_daily);
  const documentation = cents(Math.max(0, rates.documentation_fee));

  // Totals per category, each with its own tax. Storage and documentation count as fees.
  const amounts = { parts: [0, 0], paint_materials: [0, 0], labor: [0, 0], fees: [0, 0] } as Record<EstimateCategory, [number, number]>;
  for (const line of pricedLines) {
    const bucket = amounts[categoryFor(line.kind)];
    bucket[0] += line.amount;
    if (line.taxable) bucket[1] += line.amount;
  }
  amounts.fees[0] += storage + documentation;
  amounts.fees[1] += (rates.storage_taxable ? storage : 0) + (rates.documentation_fee_taxable ? documentation : 0);
  const subtotal = Object.values(amounts).reduce((sum, [amount]) => sum + amount, 0);
  const taxableSubtotal = Object.values(amounts).reduce((sum, [, taxable]) => sum + taxable, 0);
  // Tax is figured on the whole taxable amount, as it is charged. Each category shows its share;
  // any rounding cent goes to the category with the most taxable amount, so the rows add up.
  const tax = cents(taxableSubtotal * rates.tax_rate);
  const keys = Object.keys(amounts) as EstimateCategory[];
  const shares = Object.fromEntries(keys.map((key) => [key, cents(amounts[key][1] * rates.tax_rate)])) as Record<EstimateCategory, number>;
  const largest = keys.reduce((best, key) => amounts[key][1] > amounts[best][1] ? key : best, keys[0]);
  shares[largest] = cents(shares[largest] + tax - keys.reduce((sum, key) => sum + shares[key], 0));
  const breakdown = Object.fromEntries(keys.map((key) =>
    [key, { subtotal: cents(amounts[key][0]), tax: shares[key], total: cents(amounts[key][0] + shares[key]) }]
  )) as EstimateBreakdown;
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
    total: cents(subtotal + tax),
    breakdown,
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
