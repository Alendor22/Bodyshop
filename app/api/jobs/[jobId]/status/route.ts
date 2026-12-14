import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
const statusInput = z.object({
  status: z.enum(["hub_queue", "pending_partner_acceptance", "assigned", "in_progress", "ready_for_pickup", "completed", "cancelled"]),
  note: z.string().max(500).optional()
});

export async function PATCH(request: NextRequest, context: { params: Promise<{ jobId: string }> }) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const parsed = statusInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_status" }, { status: 400 });
  const { jobId } = await context.params;
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  const { data, error } = await supabase.from("jobs").update({
    status: parsed.data.status,
    updated_at: new Date().toISOString()
  }).eq("id", jobId).select("id,status").single();
  if (error) return NextResponse.json({ error: "job_update_failed" }, { status: 502 });
  await supabase.from("job_status_events").insert({
    job_id: jobId, status: parsed.data.status, note: parsed.data.note || "", actor_user_id: staffId
  });
  return NextResponse.json({ job: data });
}
