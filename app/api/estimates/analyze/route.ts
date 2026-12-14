import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createPhotoEstimate } from "@/src/lib/photo-estimate";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

// Either a review whose photos were just uploaded, or a work order to estimate from its photos.
const input = z.union([
  z.object({ review_id: z.string().uuid() }),
  z.object({ job_id: z.string().uuid() })
]);

// Review damage photos and open a draft estimate. The response carries estimate_id so the
// dashboard can take staff straight to the new estimate.
export async function POST(request: NextRequest) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  let reviewId: string | undefined;
  let jobId: string | null = null;
  let photoPaths: string[] = [];
  if ("review_id" in parsed.data) {
    const { data: review, error } = await supabase.from("photo_reviews")
      .select("id,job_id,photo_paths").eq("id", parsed.data.review_id).maybeSingle();
    if (error) return NextResponse.json({ error: "photo_review_lookup_failed" }, { status: 502 });
    if (!review) return NextResponse.json({ error: "photo_review_not_found" }, { status: 404 });
    reviewId = review.id; jobId = review.job_id; photoPaths = review.photo_paths as string[];
  } else {
    const { data: photos, error } = await supabase.from("job_photos").select("path").eq("job_id", parsed.data.job_id).order("created_at");
    if (error) return NextResponse.json({ error: "photo_storage_unavailable" }, { status: 502 });
    jobId = parsed.data.job_id; photoPaths = (photos || []).map((row) => row.path as string);
  }

  try {
    const result = await createPhotoEstimate(supabase, { reviewId, jobId, photoPaths, createdBy: staffId });
    return NextResponse.json({ ...result, job_id: jobId, human_review_required: true }, { status: 201 });
  } catch (error) {
    const code = error instanceof Error ? error.message : "photo_estimate_failed";
    return NextResponse.json({ error: code }, { status: code === "no_photos_uploaded" ? 409 : 502 });
  }
}
