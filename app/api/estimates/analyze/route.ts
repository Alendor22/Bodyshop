import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { PHOTO_BUCKET, suggestLinesFromPhotos } from "@/src/lib/damage-vision";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

const input = z.object({ review_id: z.string().uuid() });

// Step 2: after the browser finishes uploading, ask the vision model for damage lines.
// The lines go to the estimate pricing desk; prices come only from the pricebook.
export async function POST(request: NextRequest) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const { data: review, error } = await supabase.from("photo_reviews")
    .select("id,job_id,photo_paths").eq("id", parsed.data.review_id).maybeSingle();
  if (error) return NextResponse.json({ error: "photo_review_lookup_failed" }, { status: 502 });
  if (!review) return NextResponse.json({ error: "photo_review_not_found" }, { status: 404 });

  // Photos live under reviews/<id>/ (staff) or jobs/<id>/ (customer + staff); use only ones that arrived.
  const folders = [...new Set((review.photo_paths as string[]).map((path) => path.slice(0, path.lastIndexOf("/"))))];
  const listings = await Promise.all(folders.map((folder) => supabase.storage.from(PHOTO_BUCKET).list(folder, { limit: 100 })));
  const present = new Set(listings.flatMap((listing, index) => (listing.data || []).map((object) => `${folders[index]}/${object.name}`)));
  const paths = (review.photo_paths as string[]).filter((path) => present.has(path)).slice(0, 12);
  if (!paths.length) return NextResponse.json({ error: "no_photos_uploaded" }, { status: 409 });

  const { data: urls, error: urlError } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 600);
  if (urlError || !urls) return NextResponse.json({ error: "photo_storage_unavailable" }, { status: 502 });
  const signedUrls = urls.map((url) => url.signedUrl).filter(Boolean) as string[];

  let context = "";
  if (review.job_id) {
    const { data: job } = await supabase.from("jobs").select("vehicle_summary,service_type,request_notes").eq("id", review.job_id).maybeSingle();
    if (job) context = [job.vehicle_summary, job.service_type, job.request_notes].filter(Boolean).join(" · ");
  }

  const vision = await suggestLinesFromPhotos(signedUrls, context);
  const { error: updateError } = await supabase.from("photo_reviews").update({
    status: "analyzed",
    photo_paths: paths,
    suggested_lines: vision.lines,
    ai_model: vision.model,
    ai_notes: vision.notes,
    updated_at: new Date().toISOString()
  }).eq("id", review.id);
  if (updateError) return NextResponse.json({ error: "photo_review_update_failed" }, { status: 502 });

  return NextResponse.json({
    review_id: review.id,
    job_id: review.job_id,
    photos: signedUrls,
    lines: vision.lines,
    notes: vision.notes,
    model: vision.model,
    human_review_required: true
  });
}
