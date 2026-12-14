import { NextResponse } from "next/server";
import { aiStatus } from "@/src/lib/ai-config";

export async function GET() {
  return NextResponse.json({
    app: "bodyshop",
    database_configured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
    staff_auth_configured: Boolean(process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY),
    incident_ingest_configured: Boolean(process.env.INCIDENT_INGEST_SECRET),
    // Which AI features are on and which model each uses (never keys).
    ai: aiStatus()
  });
}
