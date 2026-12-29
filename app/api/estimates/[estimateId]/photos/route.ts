import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { MAX_PHOTO_BYTES, MAX_PHOTOS, PHOTO_BUCKET, PHOTO_TYPES } from "@/src/lib/damage-vision";
import { presentPhotoPaths } from "@/src/lib/photo-estimate";
import { requireStaff } from "@/src/lib/staff-auth";
import { getSupabase } from "@/src/lib/supabase";

export const runtime = "nodejs";
const MAX_ESTIMATE_PHOTOS = 24;
const idSchema = z.string().uuid();
type Context = { params: Promise<{ estimateId: string }> };
const filesSchema = z.object({ files: z.array(z.object({
  type: z.string().refine(type => type in PHOTO_TYPES),
  size: z.number().int().positive().max(MAX_PHOTO_BYTES)
})).min(1).max(MAX_PHOTOS) });

async function access(context: Context) {
  const staffId = await requireStaff();
  if (!staffId) return { ok: false as const, response: NextResponse.json({ error: "Staff access required." }, { status: 403 }) };
  const { estimateId } = await context.params;
  if (!idSchema.safeParse(estimateId).success) return { ok: false as const, response: NextResponse.json({ error: "Invalid estimate." }, { status: 400 }) };
  const db = getSupabase();
  if (!db) return { ok: false as const, response: NextResponse.json({ error: "Database is not configured." }, { status: 503 }) };
  const { data: estimate, error } = await db.from("estimates").select("id,job_id,photo_review_id,updated_at")
    .eq("id", estimateId).maybeSingle();
  if (error) return { ok: false as const, response: NextResponse.json({ error: "Could not load estimate." }, { status: 502 }) };
  if (!estimate) return { ok: false as const, response: NextResponse.json({ error: "Estimate not found." }, { status: 404 }) };
  const review = estimate.photo_review_id
    ? await db.from("photo_reviews").select("photo_paths,ai_notes,ai_model,suggested_lines").eq("id", estimate.photo_review_id).maybeSingle()
    : { data: null, error: null };
  if (review.error) return { ok: false as const, response: NextResponse.json({ error: "Could not load photo review." }, { status: 502 }) };
  let paths = (review.data?.photo_paths as string[]) || [];
  if (!paths.length && estimate.job_id) {
    const job = await db.from("job_photos").select("path").eq("job_id", estimate.job_id).order("created_at");
    if (job.error) return { ok: false as const, response: NextResponse.json({ error: "Could not load work order photos." }, { status: 502 }) };
    paths = (job.data || []).map(row => row.path as string);
  }
  return { ok: true as const, staffId, estimateId, estimate, db, review: review.data, paths };
}

export async function POST(request: NextRequest, context: Context) {
  const a = await access(context);
  if (!a.ok) return a.response;
  const parsed = filesSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose up to 8 supported photos, each under 10 MB." }, { status: 400 });
  if (a.paths.length + parsed.data.files.length > MAX_ESTIMATE_PHOTOS)
    return NextResponse.json({ error: "An estimate can hold up to 24 photos." }, { status: 400 });
  const paths = parsed.data.files.map(file => `estimates/${a.estimateId}/${randomUUID()}.${PHOTO_TYPES[file.type]}`);
  const signed = await Promise.all(paths.map(path => a.db.storage.from(PHOTO_BUCKET).createSignedUploadUrl(path)));
  if (signed.some(result => result.error || !result.data))
    return NextResponse.json({ error: "Could not prepare photo uploads." }, { status: 502 });
  return NextResponse.json({ uploads: signed.map((result, index) => ({ path: paths[index], url: result.data!.signedUrl })) });
}

export async function PATCH(request: NextRequest, context: Context) {
  const a = await access(context);
  if (!a.ok) return a.response;
  const parsed = z.object({ paths: z.array(z.string().max(250)).min(1).max(MAX_PHOTOS) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.paths.some(path => !path.startsWith(`estimates/${a.estimateId}/`) ||
    !/^estimates\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|heic|heif)$/.test(path)))
    return NextResponse.json({ error: "Invalid photo paths." }, { status: 400 });
  const added = [...new Set(parsed.data.paths)].filter(path => !a.paths.includes(path));
  if (!added.length) return NextResponse.json({ ok: true });
  if (a.paths.length + added.length > MAX_ESTIMATE_PHOTOS)
    return NextResponse.json({ error: "An estimate can hold up to 24 photos." }, { status: 400 });
  const present = await presentPhotoPaths(a.db, added);
  if (present.length !== added.length) return NextResponse.json({ error: "Some photos have not finished uploading." }, { status: 409 });
  // Copy the review so other estimates sharing it keep their original photos.
  const review = await a.db.from("photo_reviews").insert({
    job_id: a.estimate.job_id, created_by: a.staffId, status: "uploading",
    photo_paths: [...a.paths, ...added], suggested_lines: a.review?.suggested_lines || [],
    ai_notes: a.review?.ai_notes || "", ai_model: a.review?.ai_model || "none"
  }).select("id").single();
  if (review.error || !review.data) return NextResponse.json({ error: "Could not save photo review." }, { status: 502 });
  let update = a.db.from("estimates").update({ photo_review_id: review.data.id, updated_at: new Date().toISOString() }).eq("id", a.estimateId);
  update = a.estimate.photo_review_id ? update.eq("photo_review_id", a.estimate.photo_review_id) : update.is("photo_review_id", null);
  const result = await update.select("id").maybeSingle();
  if (result.error || !result.data) {
    await a.db.from("photo_reviews").delete().eq("id", review.data.id);
    return NextResponse.json({ error: "Estimate changed. Please retry the upload." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
