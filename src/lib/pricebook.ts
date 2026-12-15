import { aiEndpoint, samplingFor } from "@/src/lib/ai-config";
import { z } from "zod";
import { getSupabase } from "@/src/lib/supabase";
import type { EstimateKind, PriceCandidate } from "@/src/lib/estimate-pricing";

export type PriceLookupLine = {
  line_id: string;
  kind: EstimateKind;
  description: string;
  quantity: number;
  part_number?: string;
};
export type PriceLookupRequest = {
  vehicle: { vin?: string; year?: number; make?: string; model?: string; trim?: string };
  lines: PriceLookupLine[];
};

const candidateSchema = z.object({
  candidate_id: z.string().min(1).max(300),
  line_id: z.string().min(1).max(80),
  description: z.string().min(1).max(300),
  part_number: z.string().max(100).nullable().default(null),
  unit_price: z.number().min(0).max(1000000).nullable().default(null),
  labor_hours: z.number().min(0).max(500).nullable().default(null),
  source: z.string().min(1).max(120),
  source_reference: z.string().min(1).max(1000),
  checked_at: z.string().datetime(),
  confidence: z.enum(["high", "medium", "low"]),
  match_quality: z.enum(["exact", "likely", "weak"]),
  is_compatible: z.boolean(),
  available: z.boolean().nullable().default(null)
});
const providerSchema = z.object({
  provider: z.string().min(1).max(120),
  candidates: z.array(candidateSchema).max(1000)
});
type EbayItem = {
  itemId?: string;
  title?: string;
  itemWebUrl?: string;
  price?: { value?: string; currency?: string };
  shippingOptions?: Array<{ shippingCost?: { value?: string; currency?: string } }>;
  condition?: string;
  estimatedAvailabilityStatus?: string;
};

let tokenCache: { value: string; expiresAt: number } | null = null;

function hasLivePriceSource() {
  return Boolean((process.env.PRICEBOOK_COMPARE_URL && process.env.PRICEBOOK_API_KEY) ||
    (process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET));
}

/** A live source, or the reference price list in Supabase as the testing fallback. */
export function isPriceLookupConfigured() {
  return hasLivePriceSource() || Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export type ReferencePriceRow = {
  id: string;
  make: string;
  model: string;
  year_from: number;
  year_to: number;
  part_key: string;
  side: "left" | "right" | null;
  position: "front" | "rear" | null;
  description: string;
  part_number: string | null;
  unit_price: number | string;
  condition: string;
  source: string;
  source_reference: string;
  checked_at: string;
  notes: string | null;
};

// Order matters: the first matching phrase wins ("bumper grille" is a grille, not a cover).
const PART_KEYS: Array<[string, RegExp]> = [
  ["fog_light", /\bfog\s*(light|lamp)s?\b/],
  ["grille", /\bgrill(e)?\b/],
  ["bumper_cover", /\b(bumper\s*cover|fascia|bumper)\b/],
  ["headlight", /\b(head\s*light|head\s*lamp)s?\b/],
  ["taillight", /\b(tail\s*light|tail\s*lamp)s?\b/],
  ["fender", /\bfender\b/],
  ["hood", /\bhood\b/],
  ["mirror", /\bmirror\b/],
  ["quarter_panel", /\bquarter\s*panel\b/],
  ["door", /\bdoor\b/]
];

// Pieces of an assembly ("bumper bracket", "headlight bulb", "lower grille"). The reference list
// holds whole assemblies, so these lines are left for manual pricing rather than mispriced.
const SUBCOMPONENT = /\b(bracket|reinforcement|absorber|impact\s*bar|armature|retainer|support|mount|molding|moulding|trim|clip|bolt|bulb|lens|emblem|liner|garnish|insert|lower|valance|seal|harness|wiring|cap|guide|spoiler|lip|sensor|camera)s?\b/;

// For marketplace titles: assembly pieces sold on their own. Unlike line descriptions, a title may
// mention sensors, cameras or fog-light holes and still be the whole assembly.
const TITLE_PIECE = /\b(bracket|reinforcement|absorber|impact\s*bar|armature|retainer|support|mount|molding|moulding|trim\s*strip|clip|bolt|bulb|lens\s*only|emblem|liner|garnish|insert|lower\s*grill(e)?|valance|seal|harness|wiring|cap|guide|spoiler|lip|cover\s*only|bezel|ballast|module)s?\b/;

// Pieces sold on their own for a particular part ("headlight lens", "mirror glass", "door handle").
const PART_PIECES: Record<string, RegExp> = {
  headlight: /\b(lens|housing\s*only|bezel|tab|repair\s*kit|cover|bulb|ballast|projector|led\s*module|drl\s*module)\b/,
  taillight: /\b(lens|housing\s*only|bulb|socket|repair\s*kit)\b/,
  fog_light: /\b(bezel|cover|bulb|switch)\b/,
  mirror: /\b(glass|cover|cap|signal|turn\s*lamp|motor|puddle|actuator)\b/,
  door: /\b(handle|panel|lock|latch|hinge|glass|window|regulator|mirror|speaker|weatherstrip|seal|check|actuator|card)\b/,
  hood: /\b(hinge|latch|strut|lift\s*support|cable|release|insulation|pad|seal|emblem|scoop)\b/,
  fender: /\b(liner|flare|molding|emblem|vent|insulator)\b/,
  grille: /\b(emblem|badge|camera|bracket|molding|trim)\b/,
  bumper_cover: /\b(grill(e)?\s*(insert|only)|bracket|absorber|reinforcement|cover\s*cap|tow\s*hook|sensor\s*only)\b/,
  quarter_panel: /\b(molding|vent|extension|liner)\b/
};

/** Does a listing title sell this whole part (not a piece of it, nor a different part)? */
export function titleSellsPart(title: string, key: string) {
  const text = title.toLowerCase();
  const pattern = PART_KEYS.find(([name]) => name === key)?.[1];
  if (!pattern || !pattern.test(text) || TITLE_PIECE.test(text)) return false;
  if (PART_PIECES[key]?.test(text.replace(/\b(w\/|with)\s+[a-z ]*?(hole|holes)\b/g, ""))) return false;
  if (key === "bumper_cover" && !/\b(bumper\s*cover|fascia|bumper)\b/.test(text.replace(/bumper\s*grill(e)?/g, ""))) return false;
  if (key === "grille" && /\bbumper\s*cover\b/.test(text)) return false;
  if (key === "headlight" && /\bfog\b/.test(text)) return false;
  return true;
}

export function partKeyFor(description: string) {
  const text = description.toLowerCase();
  if (SUBCOMPONENT.test(text)) return null;
  return PART_KEYS.find(([, pattern]) => pattern.test(text))?.[0] || null;
}

export function sideFor(description: string): "left" | "right" | null {
  const text = description.toLowerCase();
  if (/\b(left|lh|driver)\b/.test(text)) return "left";
  if (/\b(right|rh|passenger)\b/.test(text)) return "right";
  return null;
}

export function positionFor(description: string): "front" | "rear" | null {
  const text = description.toLowerCase();
  if (/\b(rear|back)\b/.test(text)) return "rear";
  if (/\bfront\b/.test(text)) return "front";
  return null;
}

const norm = (value?: string) => (value || "").trim().toLowerCase();

/** Reference rows that fit the vehicle and line, as candidates. Pure, so it can be tested. */
export function matchReferencePrices(input: PriceLookupRequest, rows: ReferencePriceRow[]): PriceCandidate[] {
  const { year, make, model } = input.vehicle;
  if (!year || !make || !model) return [];
  return input.lines.flatMap((line) => {
    if (line.kind !== "part") return [];
    const key = partKeyFor(line.description);
    if (!key) return [];
    const side = sideFor(line.description);
    const position = positionFor(line.description);
    const partNeedle = line.part_number ? normalizedPart(line.part_number) : "";
    return rows.filter((row) =>
      norm(row.make) === norm(make) && norm(row.model) === norm(model) &&
      year >= row.year_from && year <= row.year_to && row.part_key === key &&
      (!row.side || !side || row.side === side) &&
      (!row.position || !position || row.position === position) &&
      (!partNeedle || (row.part_number && normalizedPart(row.part_number) === partNeedle))
    ).map((row) => {
      const exact = Boolean(partNeedle);
      return {
        candidate_id: "ref:" + row.id,
        line_id: line.line_id,
        description: row.description + (row.part_number ? " · " + row.part_number : "") + (row.notes ? " (" + row.notes + ")" : ""),
        part_number: row.part_number,
        unit_price: Math.round(Number(row.unit_price) * 100) / 100,
        labor_hours: null,
        source: row.source,
        source_reference: row.source_reference,
        checked_at: new Date(row.checked_at).toISOString(),
        confidence: exact ? "high" as const : "medium" as const,
        match_quality: exact ? "exact" as const : "likely" as const,
        is_compatible: true,
        available: null
      };
    });
  });
}

async function searchReferencePrices(input: PriceLookupRequest) {
  const supabase = getSupabase();
  if (!supabase) throw new Error("reference_prices_not_configured");
  const { make, model } = input.vehicle;
  if (!make || !model) return { provider: "Reference price list", candidates: [] as PriceCandidate[] };
  const { data, error } = await supabase.from("reference_prices")
    .select("id,make,model,year_from,year_to,part_key,side,position,description,part_number,unit_price,condition,source,source_reference,checked_at,notes")
    .eq("active", true).ilike("make", make).ilike("model", model).limit(500);
  if (error) throw new Error("reference_prices_lookup_failed");
  return {
    provider: "Reference price list · researched retailer prices (testing)",
    candidates: matchReferencePrices(input, (data || []) as ReferencePriceRow[])
  };
}

async function getEbayToken() {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 30000) return tokenCache.value;
  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("public_price_source_not_configured");
  const sandbox = process.env.EBAY_ENVIRONMENT === "sandbox";
  const apiRoot = sandbox ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
  const credentials = Buffer.from(clientId + ":" + clientSecret).toString("base64");
  const response = await fetch(apiRoot + "/identity/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + credentials,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: "https://api.ebay.com/oauth/api_scope"
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("public_price_source_auth_failed");
  const payload = await response.json() as { access_token?: string; expires_in?: number };
  if (!payload.access_token) throw new Error("public_price_source_auth_failed");
  tokenCache = {
    value: payload.access_token,
    expiresAt: Date.now() + Math.max(60, (payload.expires_in || 7200) - 60) * 1000
  };
  return tokenCache.value;
}

function normalizedPart(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const REPAIR_VERBS = /\b(replace|repair|refinish|r&i|r\s*&\s*i|remove and install|install|blend|align)\b/gi;

/** "Replace front headlight assembly left" -> "front headlight assembly left" for a marketplace search. */
export function searchablePart(description: string) {
  return description.replace(REPAIR_VERBS, " ").replace(/\s+/g, " ").trim();
}

function yearsInTitle(title: string) {
  const ranges: Array<[number, number]> = [];
  const pattern = /\b((?:19|20)\d{2})(?:\s*[-–/]\s*((?:19|20)?\d{2}))?\b/g;
  for (const match of title.matchAll(pattern)) {
    const start = Number(match[1]);
    let end = start;
    if (match[2]) end = match[2].length === 2 ? Math.floor(start / 100) * 100 + Number(match[2]) : Number(match[2]);
    if (end >= start && end - start <= 25) ranges.push([start, end]);
  }
  // Short ranges sellers use, like "17-22" (read as 2017-2022).
  for (const match of title.matchAll(/(?:^|[\s(])(\d{2})\s*-\s*(\d{2})(?=[\s),]|$)/g)) {
    const start = 2000 + Number(match[1]), end = 2000 + Number(match[2]);
    if (end >= start && end - start <= 25) ranges.push([start, end]);
  }
  return ranges;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A make or model as a whole word in a title: "Q60" or "Q 60"/"Q-60", but not inside "Q600"; "Fit" not in "Fits". */
export function wordIn(text: string, name: string) {
  const tokens = name.toLowerCase().trim().split(/[\s-]+/).filter(Boolean)
    // Let a letter-digit boundary inside a token also be written with a space or hyphen ("Q60" ~ "Q 60").
    .map((token) => token.split(/(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/).map(escapeRegex).join("[\\s-]?"));
  if (!tokens.length) return false;
  return new RegExp("(?<![a-z0-9])" + tokens.join("[\\s-]*") + "(?![a-z0-9])").test(text.toLowerCase());
}

/** Does a marketplace title plausibly describe this exact part for this vehicle? Pure; tested. */
export function titleFitsLine(title: string, vehicle: PriceLookupRequest["vehicle"], description: string) {
  const text = title.toLowerCase();
  if (!vehicle.year || !vehicle.make || !vehicle.model) return false;
  if (!wordIn(text, vehicle.make)) return false;
  if (!wordIn(text, vehicle.model)) return false;
  const years = yearsInTitle(title);
  if (!years.some(([from, to]) => vehicle.year! >= from && vehicle.year! <= to)) return false;
  const key = partKeyFor(description);
  if (!key || !titleSellsPart(title, key)) return false;
  const side = sideFor(description), titleSide = sideFor(title);
  if (side && titleSide && side !== titleSide) return false;
  const position = positionFor(description), titlePosition = positionFor(title);
  if (position && titlePosition && position !== titlePosition) return false;
  return true;
}

async function searchEbayLine(input: PriceLookupRequest, line: PriceLookupLine, token: string, apiRoot: string) {
  if (line.kind !== "part" && line.kind !== "material") return [] as PriceCandidate[];
  const vehicle = [input.vehicle.year, input.vehicle.make, input.vehicle.model, input.vehicle.trim].filter(Boolean).join(" ");
  const query = line.part_number || [vehicle, searchablePart(line.description)].filter(Boolean).join(" ");
  if (!query.trim()) return [] as PriceCandidate[];

  const url = new URL(apiRoot + "/buy/browse/v1/item_summary/search");
  url.searchParams.set("q", query.slice(0, 100));
  url.searchParams.set("limit", "10");
  url.searchParams.set("sort", "price");
  url.searchParams.set("filter", "buyingOptions:{FIXED_PRICE},priceCurrency:USD");

  const response = await fetch(url, {
    headers: {
      Authorization: "Bearer " + token,
      "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
      "X-EBAY-C-ENDUSERCTX": "contextualLocation=country%3DUS%2Czip%3D" + encodeURIComponent(process.env.EBAY_SHIPPING_ZIP || "07105")
    },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("public_price_source_lookup_failed");
  const payload = await response.json() as { itemSummaries?: EbayItem[] };
  const checkedAt = new Date().toISOString();
  const partNeedle = line.part_number ? normalizedPart(line.part_number) : "";
  return (payload.itemSummaries || []).flatMap((item) => {
    const price = Number(item.price?.value);
    if (!Number.isFinite(price) || price < 0 || !item.itemId || !item.title) return [];
    const matchingPart = Boolean(partNeedle) && normalizedPart(item.title).includes(partNeedle);
    // Without a part number (e.g. lines from a photo review), a listing is a "likely" match only
    // when its title names this vehicle, a year range covering it, the same part, and no
    // conflicting side or front/rear.
    const likely = !partNeedle && titleFitsLine(item.title, input.vehicle, line.description);
    const shippingValue = Number(item.shippingOptions?.[0]?.shippingCost?.value || 0);
    const totalPrice = Number.isFinite(shippingValue) ? price + shippingValue : price;
    const title = item.title + (item.shippingOptions?.[0]?.shippingCost ? " (shipping included in comparison)" : " (shipping may be additional)");
    return [{
      candidate_id: "ebay:" + item.itemId,
      line_id: line.line_id,
      description: title,
      part_number: line.part_number || null,
      unit_price: Math.round(totalPrice * 100) / 100,
      labor_hours: null,
      source: "eBay Browse API",
      source_reference: item.itemWebUrl || ("https://www.ebay.com/itm/" + item.itemId),
      checked_at: checkedAt,
      confidence: matchingPart || likely ? "medium" as const : "low" as const,
      match_quality: matchingPart ? "exact" as const : likely ? "likely" as const : "weak" as const,
      is_compatible: matchingPart || likely,
      available: item.estimatedAvailabilityStatus !== "OUT_OF_STOCK"
    }];
  });
}

async function searchEbay(input: PriceLookupRequest) {
  const token = await getEbayToken();
  const sandbox = process.env.EBAY_ENVIRONMENT === "sandbox";
  const apiRoot = sandbox ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
  const lines = input.lines.filter((line) => line.kind === "part" || line.kind === "material");
  const groups: PriceCandidate[][] = [];
  for (let index = 0; index < lines.length; index += 4) {
    const batch = await Promise.all(lines.slice(index, index + 4).map((line) => searchEbayLine(input, line, token, apiRoot)));
    groups.push(...batch);
  }
  return {
    provider: "eBay Browse API · active listing comparison",
    candidates: groups.flat()
  };
}

export async function comparePricebook(input: PriceLookupRequest) {
  const endpoint = process.env.PRICEBOOK_COMPARE_URL;
  const apiKey = process.env.PRICEBOOK_API_KEY;
  if (endpoint && apiKey) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error("pricebook_lookup_failed");
    const parsed = providerSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error("pricebook_response_invalid");
    return { provider: parsed.data.provider, candidates: parsed.data.candidates as PriceCandidate[] };
  }
  if (process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET) {
    // Live eBay listings alongside the researched reference prices. If eBay is unavailable
    // (e.g. a keyset that is still disabled), the reference prices still load.
    const [ebay, reference] = await Promise.allSettled([searchEbay(input), searchReferencePrices(input)]);
    if (ebay.status === "rejected") console.error("ebay_lookup_failed", ebay.reason instanceof Error ? ebay.reason.message : ebay.reason);
    const candidates = [
      ...(ebay.status === "fulfilled" ? ebay.value.candidates : []),
      ...(reference.status === "fulfilled" ? reference.value.candidates : [])
    ];
    if (ebay.status === "rejected" && reference.status === "rejected") throw ebay.reason;
    const provider = ebay.status === "fulfilled"
      ? "eBay Browse API · active listing comparison" + (reference.status === "fulfilled" && reference.value.candidates.length ? " + reference price list" : "")
      : "Reference price list · eBay unavailable";
    return { provider, candidates };
  }
  return searchReferencePrices(input);
}

function deterministicCandidate(candidates: PriceCandidate[]) {
  return candidates
    .filter((candidate) => candidate.is_compatible && candidate.match_quality !== "weak")
    .sort((a, b) => {
      const quality = (value: PriceCandidate) => value.match_quality === "exact" ? 2 : 1;
      const confidence = (value: PriceCandidate) => value.confidence === "high" ? 3 : value.confidence === "medium" ? 2 : 1;
      const available = (value: PriceCandidate) => value.available === false ? 0 : 1;
      return quality(b) - quality(a) || confidence(b) - confidence(a) ||
        available(b) - available(a) ||
        (a.unit_price ?? Number.MAX_SAFE_INTEGER) - (b.unit_price ?? Number.MAX_SAFE_INTEGER);
    })[0];
}

export async function selectPriceCandidates(
  lines: PriceLookupLine[],
  candidates: PriceCandidate[]
): Promise<{ selected: Record<string, string>; method: "hf_model" | "deterministic"; model: string }> {
  const choicesByLine = new Map<string, PriceCandidate[]>();
  for (const line of lines) {
    choicesByLine.set(line.line_id, candidates.filter((candidate) =>
      candidate.line_id === line.line_id && candidate.is_compatible && candidate.match_quality !== "weak"
    ));
  }

  const endpoint = aiEndpoint("price_match");
  const token = endpoint?.apiKey;
  const model = endpoint?.model;
  const baseUrl = endpoint?.baseUrl;
  if (endpoint && token && model) {
    try {
      const choices = Array.from(choicesByLine.entries()).flatMap(([lineId, matches]) =>
        matches.map((match) => ({
          line_id: lineId,
          candidate_id: match.candidate_id,
          description: match.description,
          part_number: match.part_number,
          unit_price: match.unit_price,
          labor_hours: match.labor_hours,
          source: match.source,
          confidence: match.confidence,
          match_quality: match.match_quality,
          available: match.available
        }))
      );
      if (choices.length) {
        const response = await fetch(baseUrl + "/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
          body: JSON.stringify({
            model,
            ...samplingFor(endpoint),
            messages: [
              { role: "system", content: "Choose the best compatible estimate catalog candidate for each repair line. Return JSON only in the form { selections: [{ line_id, candidate_id }] }. Select only candidate IDs supplied in the input. Never create or edit a price, labor time, part number, fitment, or source. If there is no suitable match, omit that line." },
              { role: "user", content: JSON.stringify({ requested_lines: lines, candidates: choices }) }
            ]
          }),
          signal: AbortSignal.timeout(10000)
        });
        if (response.ok) {
          const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
          const responseText = payload.choices?.[0]?.message?.content || "";
          const decoded = JSON.parse(responseText.match(/\{[\s\S]*\}/)?.[0] || "{}") as {
            selections?: Array<{ line_id?: string; candidate_id?: string }>;
          };
          const selected: Record<string, string> = {};
          for (const item of decoded.selections || []) {
            const valid = (choicesByLine.get(String(item.line_id)) || []).some((candidate) => candidate.candidate_id === item.candidate_id);
            if (valid && item.line_id && item.candidate_id) selected[item.line_id] = item.candidate_id;
          }
          for (const line of lines) {
            if (!selected[line.line_id]) {
              const fallback = deterministicCandidate(choicesByLine.get(line.line_id) || []);
              if (fallback) selected[line.line_id] = fallback.candidate_id;
            }
          }
          return { selected, method: "hf_model", model };
        }
      }
    } catch {
      // Invalid model output falls through to source-bound deterministic selection.
    }
  }

  const selected: Record<string, string> = {};
  for (const line of lines) {
    const fallback = deterministicCandidate(choicesByLine.get(line.line_id) || []);
    if (fallback) selected[line.line_id] = fallback.candidate_id;
  }
  return { selected, method: "deterministic", model: "source-bound comparator" };
}
