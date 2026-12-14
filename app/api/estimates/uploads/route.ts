import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { MAX_PHOTO_BYTES, MAX_PHOTOS, PHOTO_BUCKET, PHOTO_TYPES } from "@/src/lib/damage-vision";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";

const input = z.object({
  job_id: z.string().uuid().nullable().optional(),
  files: z.array(z.object({
    type: z.string().refine((type) => type in PHOTO_TYPES, "unsupported_type"),
    size: z.number().int().positive().max(MAX_PHOTO_BYTES)
  })).max(MAX_PHOTOS).default([])
}).refine((value) => value.files.length > 0 || value.job_id, { message: "add_photos_or_choose_a_job" });

// Step 1 of photo review: create a review and hand the browser signed upload URLs,
// so photos go straight to Supabase Storage instead of through this function's body limit.
export async function POST(request: NextRequest) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_upload_request", details: parsed.error.flatten() }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  // A review for a job starts with every photo already on that job (customer and staff uploads).
  let jobPhotos: string[] = [];
  if (parsed.data.job_id) {
    const { data, error } = await supabase.from("job_photos").select("path").eq("job_id", parsed.data.job_id).order("created_at");
    if (error) return NextResponse.json({ error: "photo_storage_unavailable" }, { status: 502 });
    jobPhotos = (data || []).map((row) => row.path as string);
  }
  if (!jobPhotos.length && !parsed.data.files.length) return NextResponse.json({ error: "no_photos_on_job" }, { status: 409 });

  const reviewId = randomUUID();
  const paths = parsed.data.files.map((file, index) => `reviews/${reviewId}/${index + 1}-${randomUUID()}.${PHOTO_TYPES[file.type]}`);
  const signed = await Promise.all(paths.map((path) => supabase.storage.from(PHOTO_BUCKET).createSignedUploadUrl(path)));
  const failed = signed.find((result) => result.error || !result.data);
  if (failed) return NextResponse.json({ error: "photo_storage_unavailable" }, { status: 502 });

  const { error } = await supabase.from("photo_reviews").insert({
    id: reviewId, job_id: parsed.data.job_id || null, created_by: staffId, photo_paths: [...jobPhotos, ...paths].slice(0, MAX_PHOTOS * 2)
  });
  if (error) return NextResponse.json({ error: "photo_review_create_failed" }, { status: 502 });

  return NextResponse.json({
    review_id: reviewId,
    existing_photos: jobPhotos.length,
    uploads: signed.map((result, index) => ({ path: paths[index], url: result.data!.signedUrl }))
  }, { status: 201 });
}
