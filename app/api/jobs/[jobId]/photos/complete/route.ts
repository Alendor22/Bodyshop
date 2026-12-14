import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createPhotoEstimate } from "@/src/lib/photo-estimate";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

const input = z.object({ token: z.string().min(1).max(100) });

function tokenMatches(token: string, storedHash: string | null) {
  if (!storedHash) return false;
  const a = Buffer.from(createHash("sha256").update(token).digest("hex"));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Called by the customer request page once its photo uploads finish. Opens a draft estimate
// on the work order for staff (once per job). The customer only gets an acknowledgement:
// estimates stay internal until an estimator reviews them.
export async function POST(request: NextRequest, context: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await context.params;
  if (!z.string().uuid().safeParse(jobId).success) return NextResponse.json({ error: "invalid_job_id" }, { status: 400 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "photo_upload_not_configured" }, { status: 503 });

  const { data: job } = await supabase.from("jobs")
    .select("id,photo_upload_token_hash,photo_upload_expires_at").eq("id", jobId).maybeSingle();
  const live = job?.photo_upload_expires_at && new Date(job.photo_upload_expires_at).getTime() > Date.now();
  if (!job || !live || !tokenMatches(parsed.data.token, job.photo_upload_token_hash)) {
    return NextResponse.json({ error: "upload_not_authorized" }, { status: 403 });
  }

  // Claim this work order's one automatic estimate before doing any work. A unique index
  // (migration 006) makes the claim atomic: a concurrent or repeated call fails to insert
  // and stops here, so the photo review and its model cost run once. Staff-created
  // estimates use a different source and are not limited.
  const { data: claim, error: claimError } = await supabase.from("estimates").insert({
    job_id: jobId, source: "customer_photos", status: "draft", created_by: "customer-intake",
    vehicle: {}, lines: [], totals: {}, selection_model: "photo review (pending)"
  }).select("id").single();
  if (claimError || !claim) {
    if (claimError?.code !== "23505") console.error("auto_photo_estimate_claim_failed", jobId, claimError?.message);
    return NextResponse.json({ received: true });
  }

  const { data: photos } = await supabase.from("job_photos").select("path").eq("job_id", jobId).order("created_at");
  try {
    await createPhotoEstimate(supabase, {
      jobId, photoPaths: (photos || []).map((row) => row.path as string), createdBy: "customer-intake",
      estimateId: claim.id, source: "customer_photos"
    });
  } catch (error) {
    // Release the claim so a retry (or staff's Create estimate) can try again; the request
    // and photos are saved either way.
    await supabase.from("estimates").delete().eq("id", claim.id);
    console.error("auto_photo_estimate_failed", jobId, error instanceof Error ? error.message : error);
  }
  return NextResponse.json({ received: true });
}
