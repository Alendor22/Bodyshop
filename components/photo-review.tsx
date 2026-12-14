"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Sparkles } from "lucide-react";
import { PhotoPicker } from "@/components/photo-picker";
import { MAX_PHOTOS, uploadPhotos, validatePhotos } from "@/components/photo-upload";
import { useWorkStore } from "@/store/work-store";

// Staff: upload damage photos (plus any customer photos on the chosen work order) and go
// straight to the draft estimate they create.
export function PhotoReview() {
  const router = useRouter();
  const jobs = useWorkStore((state) => state.jobs);
  const [jobId, setJobId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = Boolean(status);

  async function start() {
    setError(null);
    const invalid = validatePhotos(files);
    if (invalid) { setError(invalid); return; }
    if (!files.length && !jobId) { setError("Add photos, or choose a work order that has customer photos."); return; }
    try {
      setStatus("Uploading photos…");
      const upload = await uploadPhotos("/api/estimates/uploads", { job_id: jobId || null }, files,
        (done, total) => setStatus(`Uploading photos… ${done}/${total}`));
      setStatus("Reviewing damage and creating the estimate…");
      const response = await fetch("/api/estimates/analyze", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ review_id: upload.review_id })
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error === "no_photos_uploaded" ? "No photos reached storage. Try again."
          : payload.error === "no_photos_on_job" ? "That work order has no photos yet. Add some here."
          : String(payload.error || "Photo review failed"));
      }
      setStatus("Opening the estimate…");
      router.push(`/estimates/${payload.estimate_id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message.replaceAll("_", " ") : "Something went wrong.");
      setStatus(null);
    }
  }

  return (
    <section className="panel estimate-panel" style={{ marginTop: 16 }}>
      <div className="panel-header"><div><h2 className="panel-title">Start an estimate from photos</h2>
        <p className="panel-subtitle">Add damage photos (and/or pick a work order with customer photos). You'll be taken to the new estimate.</p></div>
        <span className="pill review"><Camera size={12} /> Photos</span></div>
      <div className="form-grid">
        <label className="span-2">Work order<select value={jobId} onChange={(event) => setJobId(event.target.value)} disabled={busy}>
          <option value="">No work order (shop photos only)</option>
          {jobs.map((job) => <option key={job.id} value={job.id}>{job.customer_name} · {job.vehicle_summary}{job.photo_count ? ` · ${job.photo_count} photos` : ""}</option>)}
        </select></label>
        <div className="span-2"><div className="field-label">Shop photos</div>
          <PhotoPicker files={files} onChange={setFiles} disabled={busy} max={MAX_PHOTOS} /></div>
        {error && <p className="form-error span-2">{error}</p>}
        <button className="button-primary span-2" type="button" onClick={start} disabled={busy}>
          <Sparkles size={14} />{status || "Upload photos & create estimate"}</button>
      </div>
    </section>
  );
}
