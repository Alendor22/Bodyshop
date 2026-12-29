/** Search links are starting points, not verified listings or fitment guarantees. */
export function partSourceLinks(vehicle: { year?: string; make?: string; model?: string; trim?: string }, description: string, partNumber?: string) {
  const part = (partNumber || "").trim();
  const name = description.replace(/\b(replace|repair|refinish|install|remove and install)\b/gi, " ").replace(/\s+/g, " ").trim();
  const query = (part ? [part, vehicle.make, vehicle.model] : [vehicle.year, vehicle.make, vehicle.model, vehicle.trim, name]).filter(Boolean).join(" ");
  const url = new URL("https://www.ebay.com/sch/i.html");
  url.searchParams.set("_nkw", query);
  return { ebay: url.href, recycler: "https://www.car-part.com/", query };
}

export function isPartSourceLine(kind: string, description: string) {
  return kind === "part" || (kind === "body" && /\breplace\b/i.test(description) &&
    /\b(bumper|headlight|headlamp|taillight|tail\s*lamp|fender|hood|grille|grill|mirror|door|panel|bracket|radiator|condenser|lamp|sensor)\b/i.test(description));
}
