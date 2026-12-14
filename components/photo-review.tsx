"use client";

import { useState } from "react";
import { ArrowDownToLine, Camera, Sparkles, Trash2 } from "lucide-react";
import { PhotoPicker } from "@/components/photo-picker";
import { MAX_PHOTOS, uploadPhotos, validatePhotos } from "@/components/photo-upload";
import { useWorkStore, type SuggestedEstimateLine } from "@/store/work-store";

// Staff photo review: gathers a job's customer photos plus shop photos, asks the vision model
// for damage lines, and hands the lines the estimator keeps to the pricing desk below.
export function PhotoReview() {
  const jobs = useWorkStore((state) => state.jobs);
  const sendToPricingDesk = useWorkStore((state) => state.importEstimateLines);
  const [jobId, setJobId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<SuggestedEstimateLine[]>([]);
  const [reviewed, setReviewed] = useState(false);
  const busy = Boolean(status);

  async function analyze() {
    setError(null);
    const invalid = validatePhotos(files);
    if (invalid) { setError(invalid); return; }
    if (!files.length && !jobId) { setError("Add photos, or choose a work order that has customer photos."); return; }
    try {
      setStatus("Uploading photos…");
      const upload = await uploadPhotos("/api/estimates/uploads", { job_id: jobId || null }, files,
        (done, total) => setStatus(`Uploading photos… ${done}/${total}`));
      setStatus("Reviewing damage…");
      const response = await fetch("/api/estimates/analyze", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ review_id: upload.review_id })
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error === "no_photos_uploaded" ? "No photos reached storage. Try again."
          : payload.error === "no_photos_on_job" ? "That work order has no photos yet. Add some here."
          : String(payload.error || "Photo review failed").replaceAll("_", " "));
      }
      setPhotos(payload.photos || []);
      setNotes(payload.notes || "");
      setLines(payload.lines || []);
      setReviewed(true);
      setFiles([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message.replaceAll("_", " ") : "Something went wrong.");
    } finally {
      setStatus(null);
    }
  }

  const update = (index: number, patch: Partial<SuggestedEstimateLine>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  return (
    <section className="panel estimate-panel" style={{ marginTop: 16 }}>
      <div className="panel-header"><div><h2 className="panel-title">Damage photos</h2>
        <p className="panel-subtitle">Customer photos on the work order plus any you add. AI suggests repair lines only; prices come from the pricebook below.</p></div>
        <span className="pill review"><Camera size={12} /> Photo review</span></div>

      <div className="form-grid">
        <label className="span-2">Work order<select value={jobId} onChange={(event) => setJobId(event.target.value)} disabled={busy}>
          <option value="">No work order (shop photos only)</option>
          {jobs.map((job) => <option key={job.id} value={job.id}>{job.customer_name} · {job.vehicle_summary}</option>)}
        </select></label>
        <div className="span-2"><div className="field-label">Shop photos</div>
          <PhotoPicker files={files} onChange={setFiles} disabled={busy} max={MAX_PHOTOS} /></div>
        {error && <p className="form-error span-2">{error}</p>}
        <button className="button-primary span-2" type="button" onClick={analyze} disabled={busy}>
          <Sparkles size={14} />{status || (reviewed ? "Review photos again" : "Upload & suggest repair lines")}</button>
      </div>

      {reviewed && <>
        {photos.length > 0 && <div className="photo-picker" style={{ marginTop: 16 }}>
          {photos.map((url, index) => (
            <a className="photo-thumb" key={url} href={url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Damage photo ${index + 1}`} />
            </a>
          ))}
        </div>}
        {notes && <div className="notice" style={{ marginTop: 12 }}>{notes}</div>}
        {lines.length ? <div className="estimate-lines" style={{ marginTop: 12 }}>
          {lines.map((line, index) => (
            <div className="estimate-line-editor" key={index}>
              <select aria-label="Line type" value={line.kind} onChange={(event) => update(index, { kind: event.target.value as SuggestedEstimateLine["kind"] })}>
                {["body", "mechanical", "paint", "part", "material"].map((kind) => <option key={kind}>{kind}</option>)}
              </select>
              <input aria-label="Description" value={line.description} onChange={(event) => update(index, { description: event.target.value })} />
              <span className="pill">{line.confidence} confidence</span>
              <input aria-label="Hours or quantity" type="number" min="0" step="0.1" value={line.quantity}
                onChange={(event) => update(index, { quantity: Number(event.target.value) || 0 })} />
              <span />
              <button type="button" className="icon-button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, i) => i !== index))}><Trash2 size={15} /></button>
            </div>
          ))}
        </div> : <p className="estimate-message">No repair lines suggested. Add lines in the pricing desk below.</p>}
        <div className="estimate-actions">
          <button className="button-primary" type="button" disabled={!lines.some((line) => line.description.trim())}
            onClick={() => sendToPricingDesk({ jobId: jobId || null, lines: lines.filter((line) => line.description.trim()) })}>
            <ArrowDownToLine size={14} />Send lines to pricing desk</button>
        </div>
      </>}
    </section>
  );
}
