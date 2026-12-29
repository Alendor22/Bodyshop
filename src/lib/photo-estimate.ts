import type { SupabaseClient } from "@supabase/supabase-js";
import { PHOTO_BUCKET, suggestLinesFromPhotos, type SuggestedLine } from "@/src/lib/damage-vision";

export type PhotoEstimateResult = {
  estimate_id: string;
  review_id: string;
  photos: string[];
  lines: SuggestedLine[];
  notes: string;
  model: string;
};

/** Keep only photo paths whose objects actually reached storage. */
export async function presentPhotoPaths(supabase: SupabaseClient, paths: string[]) {
  const folders = [...new Set(paths.map((path) => path.slice(0, path.lastIndexOf("/"))))];
  const listings = await Promise.all(folders.map((folder) => supabase.storage.from(PHOTO_BUCKET).list(folder, { limit: 100 })));
  const present = new Set(listings.flatMap((listing, index) => (listing.data || []).map((object) => `${folders[index]}/${object.name}`)));
  return paths.filter((path) => present.has(path));
}

export async function signPhotoUrls(supabase: SupabaseClient, paths: string[], seconds = 600) {
  if (!paths.length) return [];
  const { data } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, seconds);
  return (data || []).map((item) => item.signedUrl).filter(Boolean) as string[];
}

/**
 * Review a set of damage photos and open a draft estimate from them.
 * The draft holds AI-suggested repair lines only; prices are added at the pricing desk.
 */
export async function createPhotoEstimate(
  supabase: SupabaseClient,
  input: {
    reviewId?: string;
    jobId: string | null;
    photoPaths: string[];
    createdBy: string;
    /** Fill in an estimate row that was already claimed, instead of inserting a new one. */
    estimateId?: string;
    source?: "photos" | "customer_photos";
    /**
     * Re-run on an existing estimate: change only the AI review link and, when the AI
     * suggested lines, the lines (clearing stale totals). Vehicle details, author, source,
     * and — if nothing was suggested, e.g. the model call failed — lines and totals stay as saved.
     */
    rerun?: boolean;
  }
): Promise<PhotoEstimateResult> {
  const paths = (await presentPhotoPaths(supabase, input.photoPaths)).slice(0, input.rerun ? 24 : 12);
  if (!paths.length) throw new Error("no_photos_uploaded");

  let context = "";
  let vehicleSummary = "";
  if (input.jobId) {
    const { data: job } = await supabase.from("jobs").select("vehicle_summary,service_type,request_notes").eq("id", input.jobId).maybeSingle();
    if (job) {
      vehicleSummary = job.vehicle_summary || "";
      context = [job.vehicle_summary, job.service_type, job.request_notes].filter(Boolean).join(" · ");
    }
  }

  const photos = await signPhotoUrls(supabase, (input.rerun ? paths.slice(-12) : paths.slice(0, 12)));
  const vision = await suggestLinesFromPhotos(photos, context);
  const now = new Date().toISOString();

  const reviewRow = {
    job_id: input.jobId,
    created_by: input.createdBy,
    status: "analyzed",
    photo_paths: paths,
    suggested_lines: vision.lines,
    ai_model: vision.model,
    ai_notes: vision.notes,
    updated_at: now
  };
  const review = input.reviewId
    ? await supabase.from("photo_reviews").update(reviewRow).eq("id", input.reviewId).select("id").single()
    : await supabase.from("photo_reviews").insert(reviewRow).select("id").single();
  if (review.error || !review.data) throw new Error("photo_review_save_failed");

  const estimateRow = {
    job_id: input.jobId,
    vehicle: vehicleSummary ? { summary: vehicleSummary } : {},
    lines: vision.lines.map((line, index) => ({ line_id: `photo-${index + 1}`, ...line })),
    totals: {},
    selection_model: vision.model === "none" ? "photo review (AI not configured)" : "photo review · " + vision.model,
    status: "draft",
    created_by: input.createdBy,
    photo_review_id: review.data.id,
    source: input.source || "photos",
    updated_at: now
  };
  const rerunUpdate: Record<string, unknown> = { photo_review_id: review.data.id, selection_model: estimateRow.selection_model, updated_at: now };
  if (vision.lines.length) Object.assign(rerunUpdate, { lines: estimateRow.lines, totals: {}, status: "draft" });
  const { data: estimate, error } = input.estimateId
    ? await supabase.from("estimates").update(input.rerun ? rerunUpdate : estimateRow).eq("id", input.estimateId).select("id").single()
    : await supabase.from("estimates").insert(estimateRow).select("id").single();
  if (error || !estimate) throw new Error("estimate_create_failed");

  return { estimate_id: estimate.id, review_id: review.data.id, photos, lines: vision.lines, notes: vision.notes, model: vision.model };
}
