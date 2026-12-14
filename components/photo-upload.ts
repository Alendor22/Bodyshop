"use client";

export const ACCEPTED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const MAX_PHOTOS = 8;
const MAX_EDGE = 1800;
const MAX_BYTES = 10 * 1024 * 1024;

// Phone photos are often 3–8 MB. Re-encode to a ~1800px JPEG before upload: faster on cellular,
// cheaper to store, and plenty of detail for an estimator or a vision model. Falls back to the
// original file if the browser can't decode it (e.g. HEIC outside Safari).
export async function preparePhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.type === "image/jpeg" && file.size < 2_500_000) { bitmap.close(); return file; }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export function validatePhotos(files: File[]) {
  if (files.length > MAX_PHOTOS) return `Choose up to ${MAX_PHOTOS} photos.`;
  const bad = files.find((file) => file.type && !ACCEPTED_PHOTO_TYPES.includes(file.type));
  if (bad) return `${bad.name} isn't a supported photo type.`;
  return null;
}

type Upload = { path: string; url: string };

// Requests signed URLs from `endpoint`, then PUTs each prepared photo straight to storage.
export async function uploadPhotos(
  endpoint: string,
  body: Record<string, unknown>,
  files: File[],
  onProgress?: (done: number, total: number) => void
) {
  const prepared = await Promise.all(files.map(preparePhoto));
  const tooBig = prepared.find((blob) => blob.size > MAX_BYTES);
  if (tooBig) throw new Error("A photo is larger than 10 MB even after resizing.");

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, files: prepared.map((blob) => ({ type: blob.type || "image/jpeg", size: blob.size })) })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "upload_request_failed");

  const uploads: Upload[] = payload.uploads || [];
  let done = 0;
  onProgress?.(0, uploads.length);
  await Promise.all(uploads.map(async (upload, index) => {
    const blob = prepared[index];
    const put = await fetch(upload.url, {
      method: "PUT",
      headers: { "content-type": blob.type || "image/jpeg", "x-upsert": "false" },
      body: blob
    });
    if (!put.ok) throw new Error("A photo failed to upload. Check your connection and try again.");
    onProgress?.(++done, uploads.length);
  }));
  return payload as { uploads: Upload[]; review_id?: string; existing_photos?: number };
}
