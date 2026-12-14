import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { MAX_PHOTO_BYTES, MAX_PHOTOS, PHOTO_BUCKET, PHOTO_TYPES } from "@/src/lib/damage-vision";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";

const input = z.object({
  token: z.string().max(100).optional(),
  files: z.array(z.object({
    type: z.string().refine((type) => type in PHOTO_TYPES, "unsupported_type"),
    size: z.number().int().positive().max(MAX_PHOTO_BYTES)
  })).min(1).max(MAX_PHOTOS)
});

function tokenMatches(token: string, storedHash: string | null) {
  if (!storedHash) return false;
  const a = Buffer.from(createHash("sha256").update(token).digest("hex"));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Issues signed upload URLs for damage photos on a job.
// Customers authenticate with the photo_upload_token from their intake response; staff with Clerk.
export async function POST(request: NextRequest, context: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await context.params;
  if (!z.string().uuid().safeParse(jobId).success) return NextResponse.json({ error: "invalid_job_id" }, { status: 400 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_upload_request", details: parsed.error.flatten() }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "photo_upload_not_configured" }, { status: 503 });

  const { data: job, error } = await supabase.from("jobs")
    .select("id,photo_upload_token_hash,photo_upload_expires_at").eq("id", jobId).maybeSingle();
  if (error) return NextResponse.json({ error: "job_lookup_failed" }, { status: 502 });

  let uploader: string | null = null;
  if (parsed.data.token) {
    const live = job?.photo_upload_expires_at && new Date(job.photo_upload_expires_at).getTime() > Date.now();
    if (job && live && tokenMatches(parsed.data.token, job.photo_upload_token_hash)) uploader = "customer";
  } else {
    uploader = await requireStaff();
  }
  // Same response for unknown job and bad token, so job IDs can't be probed.
  if (!uploader || !job) return NextResponse.json({ error: "upload_not_authorized" }, { status: 403 });

  const { count, error: countError } = await supabase.from("job_photos")
    .select("id", { count: "exact", head: true }).eq("job_id", jobId);
  if (countError) return NextResponse.json({ error: "photo_storage_unavailable" }, { status: 502 });
  const limit = uploader === "customer" ? MAX_PHOTOS : MAX_PHOTOS * 3;
  if ((count || 0) + parsed.data.files.length > limit) return NextResponse.json({ error: "photo_limit_reached", limit }, { status: 409 });

  const paths = parsed.data.files.map((file) => `jobs/${jobId}/${randomUUID()}.${PHOTO_TYPES[file.type]}`);
  const signed = await Promise.all(paths.map((path) => supabase.storage.from(PHOTO_BUCKET).createSignedUploadUrl(path)));
  if (signed.some((result) => result.error || !result.data)) return NextResponse.json({ error: "photo_storage_unavailable" }, { status: 502 });

  const { error: insertError } = await supabase.from("job_photos")
    .insert(paths.map((path) => ({ job_id: jobId, path, uploaded_by: uploader })));
  if (insertError) return NextResponse.json({ error: "photo_record_failed" }, { status: 502 });

  return NextResponse.json({ uploads: signed.map((result, index) => ({ path: paths[index], url: result.data!.signedUrl })) }, { status: 201 });
}
