import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { aiEndpoint } from "@/src/lib/ai-config";
import { createPhotoEstimate } from "@/src/lib/photo-estimate";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

// Re-run the AI damage review on an estimate's photos and replace its lines with the new
// suggestions. Used after AI is switched on, or to retry a review that found nothing.
export async function POST(_request: NextRequest, context: { params: Promise<{ estimateId: string }> }) {
  const staffId = await requireStaff();
  if (!staffId) return NextResponse.json({ error: "staff_access_not_configured_or_not_allowed" }, { status: 403 });
  const { estimateId } = await context.params;
  if (!z.string().uuid().safeParse(estimateId).success) return NextResponse.json({ error: "invalid_estimate_id" }, { status: 400 });
  if (!aiEndpoint("vision")) return NextResponse.json({ error: "ai_review_not_configured" }, { status: 503 });
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });

  const { data: estimate, error } = await supabase.from("estimates")
    .select("id,job_id,source,created_by,photo_review_id").eq("id", estimateId).maybeSingle();
  if (error) return NextResponse.json({ error: "estimate_query_failed" }, { status: 502 });
  if (!estimate) return NextResponse.json({ error: "estimate_not_found" }, { status: 404 });

  // Photos come from the estimate's photo review, or else from its work order.
  let photoPaths: string[] = [];
  if (estimate.photo_review_id) {
    const { data: review } = await supabase.from("photo_reviews").select("photo_paths").eq("id", estimate.photo_review_id).maybeSingle();
    photoPaths = (review?.photo_paths as string[]) || [];
  }
  if (!photoPaths.length && estimate.job_id) {
    const { data: photos } = await supabase.from("job_photos").select("path").eq("job_id", estimate.job_id).order("created_at");
    photoPaths = (photos || []).map((row) => row.path as string);
  }
  if (!photoPaths.length) return NextResponse.json({ error: "no_photos_on_estimate" }, { status: 409 });

  try {
    const result = await createPhotoEstimate(supabase, {
      reviewId: estimate.photo_review_id || undefined,
      jobId: estimate.job_id,
      photoPaths,
      createdBy: estimate.created_by,
      estimateId: estimate.id,
      source: estimate.source === "customer_photos" ? "customer_photos" : "photos",
      keepLinesWhenNoneSuggested: true
    });
    return NextResponse.json({ estimate_id: estimate.id, lines: result.lines, notes: result.notes, model: result.model });
  } catch (caught) {
    const code = caught instanceof Error ? caught.message : "photo_review_failed";
    return NextResponse.json({ error: code }, { status: code === "no_photos_uploaded" ? 409 : 502 });
  }
}
