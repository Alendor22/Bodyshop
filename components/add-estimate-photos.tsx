"use client";
import { useState } from "react";
import { PhotoPicker } from "@/components/photo-picker";
import { MAX_PHOTOS, uploadPhotos, validatePhotos } from "@/components/photo-upload";

export function AddEstimatePhotos({ estimateId, count, onAdded }: { estimateId: string; count: number; onAdded: () => Promise<void> }) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const max = Math.min(MAX_PHOTOS, Math.max(0, 24 - count));
  async function save() {
    const invalid = validatePhotos(files);
    if (invalid) { setMessage(invalid); return; }
    if (!files.length || files.length > max) return;
    setBusy(true); setMessage("Preparing photos…");
    try {
      const endpoint = `/api/estimates/${estimateId}/photos`;
      const result = await uploadPhotos(endpoint, {}, files, (done, total) => setMessage(`Uploading ${done} of ${total} photos…`));
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: result.uploads.map(upload => upload.path) })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not attach photos.");
      setFiles([]); setMessage("Photos added to this estimate.");
      await onAdded();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Photo upload failed. Try again.");
    } finally { setBusy(false); }
  }
  return <div style={{ marginTop: 12 }}>
    {max > 0 ? <>
      <PhotoPicker files={files} onChange={setFiles} disabled={busy} max={max} />
      <button type="button" className="button-primary" disabled={busy || !files.length} onClick={() => void save()}>
        {busy ? "Uploading…" : "Save additional photos"}
      </button>
    </> : <p>Photo limit reached.</p>}
    {message && <p role="status" className="estimate-message">{message}</p>}
  </div>;
}
