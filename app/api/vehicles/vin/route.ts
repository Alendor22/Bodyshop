import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/src/lib/staff-auth";
import { aiEndpoint, samplingFor } from "@/src/lib/ai-config";

export const runtime = "nodejs";
export const maxDuration = 60;

const vinSchema = z.string().trim().toUpperCase().regex(/^[A-HJ-NPR-Z0-9]{17}$/);
const inputSchema = z.union([
  z.object({ vin: vinSchema }),
  z.object({ image: z.string().max(3_000_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/) })
]);

export async function POST(request: NextRequest) {
  if (!await requireStaff()) return NextResponse.json({ error: "Staff sign-in required." }, { status: 403 });
  if (Number(request.headers.get("content-length") || 0) > 3_100_000)
    return NextResponse.json({ error: "Photo is too large." }, { status: 413 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a 17-character VIN or upload a supported photo." }, { status: 400 });

  if ("image" in parsed.data) {
    const endpoint = aiEndpoint("vision");
    if (!endpoint) return NextResponse.json({ error: "Photo reading is not configured. Enter the VIN manually." }, { status: 503 });
    try {
      const response = await fetch(endpoint.baseUrl + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + endpoint.apiKey },
        body: JSON.stringify({
          model: endpoint.model, ...samplingFor(endpoint),
          messages: [
            { role: "system", content: "Read the vehicle identification number from the image. Return JSON with a single key vin. Use null if any character is unclear. Never guess." },
            { role: "user", content: [{ type: "text", text: "Read the full VIN from this photo." }, { type: "image_url", image_url: { url: parsed.data.image } }] }
          ]
        }),
        signal: AbortSignal.timeout(45000)
      });
      if (!response.ok) throw new Error("provider");
      const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
      const content = payload.choices?.[0]?.message?.content || "";
      const result = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] || "{}") as { vin?: unknown };
      const vin = vinSchema.safeParse(result.vin);
      if (!vin.success) return NextResponse.json({ error: "VIN could not be read. Try a clearer photo or type it." }, { status: 422 });
      return NextResponse.json({ vin: vin.data });
    } catch {
      return NextResponse.json({ error: "Photo reading failed. Try again or type the VIN." }, { status: 502 });
    }
  }

  try {
    const response = await fetch("https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/" + parsed.data.vin + "?format=json", {
      signal: AbortSignal.timeout(12000), cache: "no-store"
    });
    if (!response.ok) throw new Error("vpic");
    const payload = await response.json() as { Results?: Array<Record<string, string | null>> };
    const row = payload.Results?.[0];
    if (!row || !row.Make || !row.Model || !row.ModelYear)
      return NextResponse.json({ error: "NHTSA could not identify this vehicle. Check the VIN and enter details manually if needed." }, { status: 422 });
    return NextResponse.json({
      vin: parsed.data.vin, year: row.ModelYear, make: row.Make, model: row.Model, trim: row.Trim || "",
      warning: row.ErrorCode && row.ErrorCode !== "0" ? row.ErrorText || "NHTSA reported a decoding warning. Verify the VIN." : null
    });
  } catch {
    return NextResponse.json({ error: "NHTSA is unavailable. Try again or enter vehicle details manually." }, { status: 502 });
  }
}
