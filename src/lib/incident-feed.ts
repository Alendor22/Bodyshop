import Parser from "rss-parser";
import { createHash } from "node:crypto";

const parser = new Parser({
  timeout: 10_000,
  customFields: { item: [["geo:lat", "geoLat"], ["geo:long", "geoLong"], ["georss:point", "geoPoint"]] }
});

export type FeedIncident = {
  source_event_id: string;
  title: string;
  description: string;
  source_url: string | null;
  occurred_at: string | null;
  latitude: number | null;
  longitude: number | null;
  category: "collision" | "vehicle_disabled" | "other";
  distance_miles: number | null;
};

function numeric(value: unknown) {
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function getCoordinates(item: Record<string, unknown>) {
  const lat = numeric(item.geoLat);
  const lon = numeric(item.geoLong);
  if (lat !== null && lon !== null) return { lat, lon };
  const raw = String(item.geoPoint || item.content || item.contentSnippet || "");
  const match = raw.match(/(-?\d{1,2}\.\d+)\s+(-?\d{1,3}\.\d+)/);
  return match ? { lat: Number(match[1]), lon: Number(match[2]) } : { lat: null, lon: null };
}

function isoDate(value: unknown) {
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function categoryFor(text: string): FeedIncident["category"] {
  if (/crash|collision|accident|overturn|rollover/i.test(text)) return "collision";
  if (/disabled vehicle|stalled vehicle|broken down/i.test(text)) return "vehicle_disabled";
  return "other";
}

function distanceMiles(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function getNearbyIncidents() {
  const feedUrl = process.env.INCIDENT_FEED_URL || "https://511nj.org/client/rest/rss/RSSActiveIncidents";
  const feed = await parser.parseURL(feedUrl);
  const centerLat = Number(process.env.INCIDENT_CENTER_LAT || "40.72266");
  const centerLon = Number(process.env.INCIDENT_CENTER_LON || "-74.13874");
  const radius = Number(process.env.INCIDENT_RADIUS_MILES || "10");

  return feed.items.map((raw) => {
    const item = raw as unknown as Record<string, unknown>;
    const title = String(item.title || "Traffic incident");
    const description = String(item.contentSnippet || item.content || item.summary || title).replace(/\s+/g, " ").trim().slice(0, 1200);
    const coords = getCoordinates(item);
    const category = categoryFor(title + " " + description);
    const distance = coords.lat === null || coords.lon === null ? null : distanceMiles(centerLat, centerLon, coords.lat, coords.lon);
    const stableKey = String(item.guid || item.link || (title + "|" + String(item.isoDate || item.pubDate || description)));
    return {
      source_event_id: createHash("sha256").update(stableKey).digest("hex"),
      title,
      description,
      source_url: item.link ? String(item.link) : null,
      occurred_at: isoDate(item.isoDate || item.pubDate),
      latitude: coords.lat,
      longitude: coords.lon,
      category,
      distance_miles: distance === null ? null : Math.round(distance * 10) / 10
    } satisfies FeedIncident;
  }).filter((incident) => {
    if (incident.category === "other") return false;
    if (incident.distance_miles !== null) return incident.distance_miles <= radius;
    return /newark|kearny|harrison|belleville|irvington|north arlington|elizabeth|east orange/i.test(incident.title + " " + incident.description);
  });
}
