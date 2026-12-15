import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runIncidentIngest } from "@/src/lib/incident-ingest";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 30;

function authorized(header: string | null, secret: string) {
  const expected = Buffer.from("Bearer " + secret);
  const received = Buffer.from(header || "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function POST(request: NextRequest) {
  const secret = process.env.INCIDENT_INGEST_SECRET;
  if (!secret) return NextResponse.json({ error: "incident_ingest_not_configured" }, { status: 503 });
  if (!authorized(request.headers.get("authorization"), secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  try {
    return NextResponse.json(await runIncidentIngest(supabase));
  } catch (error) {
    console.error("incident_ingest_failed", error);
    return NextResponse.json({ error: "incident_ingest_failed" }, { status: 502 });
  }
}
