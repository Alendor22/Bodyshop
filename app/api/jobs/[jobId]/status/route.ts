import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
const statusInput = z.object({
  status: z.enum(["hub_queue", "pending_partner_acceptance", "assigned", "in_progress", "ready_for_pickup", "completed", "cancelled"]),
  note: z.string().trim().max(500).optional()
});
const jobIdSchema = z.string().uuid();

export async function PATCH(request: NextRequest, context: { params: Promise<{ jobId: string }> }) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const { jobId } = await context.params;
  if (!jobIdSchema.safeParse(jobId).success) return NextResponse.json({ error: "invalid_job_id" }, { status: 400 });
  const parsed = statusInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_status" }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const { data, error } = await supabase.from("jobs").update({
    status: parsed.data.status,
    updated_at: new Date().toISOString()
  }).eq("id", jobId).select("id,status").maybeSingle();
  if (error) return NextResponse.json({ error: "job_update_failed" }, { status: 502 });
  if (!data) return NextResponse.json({ error: "job_not_found" }, { status: 404 });

  const { error: eventError } = await supabase.from("job_status_events").insert({
    job_id: jobId, status: parsed.data.status, note: parsed.data.note || "", actor_user_id: staffId
  });
  if (eventError) console.error("job_status_event_failed", jobId, eventError.message);
  return NextResponse.json({ job: data });
}
