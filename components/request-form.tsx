"use client";

import { useState, type FormEvent } from "react";
import { Camera, CheckCircle2 } from "lucide-react";
import { MAX_PHOTOS, uploadPhotos, validatePhotos } from "@/components/photo-upload";
import { PhotoPicker } from "@/components/photo-picker";

type Stage = "form" | "sending" | "uploading" | "done";

export function RequestForm({ incidentId }: { incidentId?: string }) {
  const [stage, setStage] = useState<Stage>("form");
  const [photos, setPhotos] = useState<File[]>([]);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [photoWarning, setPhotoWarning] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const photoError = validatePhotos(photos);
    if (photoError) { setError(photoError); return; }
    const form = new FormData(event.currentTarget);
    setStage("sending");
    const response = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        incident_id: incidentId,
        customer_name: form.get("customer_name"),
        phone: form.get("phone"),
        vehicle_summary: form.get("vehicle_summary"),
        service_type: form.get("service_type"),
        pickup_zip: form.get("pickup_zip"),
        request_notes: form.get("request_notes") || "",
        share_with_cooperative: form.get("consent") === "on",
        website: form.get("website") || undefined
      })
    }).catch(() => null);
    const payload = await response?.json().catch(() => ({}));
    if (!response?.ok) {
      setStage("form");
      setError(response?.status === 429 ? "We already have several recent requests from this number. We'll be in touch soon."
        : payload?.error === "invalid_request" ? "Please check the highlighted details and try again."
        : "We couldn't send your request. Please call the shop at (973) 679-6854.");
      return;
    }
    if (photos.length) {
      setStage("uploading");
      try {
        await uploadPhotos(`/api/jobs/${payload.job.id}/photos`, { token: payload.photo_upload_token }, photos,
          (done, total) => setProgress(`${done} of ${total} photos uploaded`));
        // Tell the shop the photos are in: this opens a draft estimate on the work order for staff.
        setProgress("Sending photos to the shop…");
        await fetch(`/api/jobs/${payload.job.id}/photos/complete`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: payload.photo_upload_token })
        }).catch(() => null);
      } catch {
        // The request itself is saved; a failed photo upload shouldn't lose it.
        setPhotoWarning("Your request was received, but the photos didn't finish uploading. The shop may ask you to send them again.");
      }
    }
    setStage("done");
  }

  if (stage === "done") {
    return <div className="empty-state success"><CheckCircle2 size={22} /><strong>Request received</strong>
      {photos.length ? "Your photos are with the shop and an estimate has been started. " : ""}A shop estimator will review it and contact you.{photoWarning && <p className="form-error">{photoWarning}</p>}</div>;
  }

  const busy = stage !== "form";
  return (
    <form className="form-grid" onSubmit={submit}>
      {incidentId && <p className="field-hint span-2">This request includes an incident reference. You can describe what happened below.</p>}
      <label>Full name<input name="customer_name" required maxLength={120} autoComplete="name" /></label>
      <label>Phone<input name="phone" required inputMode="tel" autoComplete="tel" minLength={7} maxLength={30} /></label>
      <label className="span-2">Vehicle (year, make, model)<input name="vehicle_summary" required minLength={3} maxLength={180} placeholder="2019 Honda Accord" /></label>
      <label>Service<select name="service_type" required defaultValue="collision">
        <option value="collision">Collision</option><option value="paint">Paint</option><option value="glass">Glass</option>
        <option value="mechanical">Mechanical</option><option value="tow">Tow</option>
      </select></label>
      <label>Vehicle ZIP<input name="pickup_zip" required inputMode="numeric" pattern="\d{5}" maxLength={5} autoComplete="postal-code" /></label>
      <label className="span-2">What happened?<textarea name="request_notes" maxLength={1500} rows={3} /></label>
      <div className="span-2">
        <div className="field-label"><Camera size={14} /> Damage photos (up to {MAX_PHOTOS})</div>
        <p className="field-hint">Include one photo of the whole car, close-ups of each damaged area, and the VIN plate if you can.</p>
        <PhotoPicker files={photos} onChange={setPhotos} disabled={busy} />
      </div>
      {/* Honeypot: hidden from people, often filled by bots. */}
      <input name="website" tabIndex={-1} autoComplete="off" className="honeypot" aria-hidden="true" />
      <label className="span-2 checkbox"><input type="checkbox" name="consent" required />
        I agree that Precise Line 1 Auto Body may share my contact details, vehicle information, and photos with partner shops in its cooperative network to handle this request.</label>
      {error && <p className="form-error span-2">{error}</p>}
      <button className="button-primary span-2" type="submit" disabled={busy}>
        {stage === "sending" ? "Sending…" : stage === "uploading" ? progress || "Uploading photos…" : "Send request"}
      </button>
    </form>
  );
}
