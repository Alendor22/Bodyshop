"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Camera, RefreshCw, Sparkles } from "lucide-react";
import { AddEstimatePhotos } from "@/components/add-estimate-photos";
import { EstimateBuilder, type OpenEstimate } from "@/components/estimate-builder";
import { useWorkStore } from "@/store/work-store";

type Loaded = {
  estimate: { id: string; updated_at?: string; job_id: string | null; vehicle: Record<string, unknown>; lines: OpenEstimate["lines"]; storage_days?: number; status: string; source: string; created_at: string };
  job: { customer_name: string; phone: string; vehicle_summary: string; service_type: string; request_notes: string; status: string; assigned_shop_name: string | null } | null;
  photos: string[];
  ai_notes: string;
  ai_model: string;
};

export function EstimatePage({ estimateId }: { estimateId: string }) {
  const loadWorkspace = useWorkStore((state) => state.loadWorkspace);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<"signin" | "missing" | "failed" | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");

  const load = useCallback(() => fetch(`/api/estimates/${estimateId}`, { cache: "no-store" })
    .then(async (response) => {
      if (response.status === 401 || response.status === 403) return setError("signin");
      if (response.status === 404) return setError("missing");
      if (!response.ok) return setError("failed");
      setData(await response.json());
    })
    .catch(() => setError("failed")), [estimateId]);

  useEffect(() => { void loadWorkspace(); void load(); }, [load, loadWorkspace]);

  // Run the AI damage review again on this estimate's photos and refill its lines.
  async function runReview() {
    if (data?.estimate.lines.length && !window.confirm("Replace this estimate's current lines with new AI suggestions?")) return;
    setReviewing(true); setReviewMessage("Reviewing the photos…");
    const response = await fetch(`/api/estimates/${estimateId}/review`, { method: "POST" }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (response?.ok) {
      setReviewMessage(payload.lines.length
        ? `AI suggested ${payload.lines.length} repair line${payload.lines.length === 1 ? "" : "s"}. Check each against the photos.`
        : payload.notes || "The AI didn't suggest any lines from these photos.");
      await load();
    } else {
      setReviewMessage(payload?.error === "ai_review_not_configured"
        ? "AI review isn't switched on yet. Add HF_TOKEN in Vercel, then redeploy."
        : payload?.error === "no_photos_on_estimate" ? "This estimate has no photos to review."
        : "The AI review didn't finish. Try again in a moment.");
    }
    setReviewing(false);
  }

  const back = <a className="button-secondary" href="/"><ArrowLeft size={14} />Dashboard</a>;
  if (error) {
    const message = error === "signin" ? "Sign in with a staff account to open this estimate."
      : error === "missing" ? "This estimate doesn't exist or was removed." : "The estimate couldn't be loaded. Refresh to try again.";
    return <main className="estimate-page"><div className="empty-state"><strong>Estimate unavailable</strong>{message}
      <div className="top-actions" style={{ marginTop: 12 }}>{back}{error === "signin" && <a className="button-primary" href={`/sign-in?redirect_url=/estimates/${estimateId}`}>Sign in</a>}</div></div></main>;
  }
  if (!data) return <main className="estimate-page"><div className="empty-state"><strong>Loading estimate…</strong></div></main>;

  const { estimate, job, photos, ai_notes, ai_model } = data;
  // Keep the "2017 Infiniti Q60" summary (or the work order's) so the pricing desk can fill year/make/model.
  const vehicle = Object.fromEntries(Object.entries(estimate.vehicle || {}).filter(([key]) => ["year", "make", "model", "trim", "vin", "summary"].includes(key))) as OpenEstimate["vehicle"];
  if (vehicle && !vehicle.summary && job?.vehicle_summary) vehicle.summary = job.vehicle_summary;
  const aiOff = ai_model === "none";

  return (
    <main className="estimate-page">
      <header className="topbar">
        <div><div className="eyebrow">Estimate · {estimate.source === "photos" ? "from damage photos" : "manual"} · {new Date(estimate.created_at).toLocaleString()}</div>
          <h1>{job ? `${job.customer_name} · ${job.vehicle_summary}` : String(estimate.vehicle?.summary || "Estimate")}</h1></div>
        <div className="top-actions">{back}</div>
      </header>

      {job && <div className="notice">{job.service_type} · {job.phone} · {job.assigned_shop_name || "Hub"} · {job.status.replaceAll("_", " ")}{job.request_notes ? ` — “${job.request_notes}”` : ""}</div>}

      <section className="panel estimate-panel">
        <div className="panel-header"><div><h2 className="panel-title">Damage photos</h2>
          <p className="panel-subtitle">{photos.length} photo{photos.length === 1 ? "" : "s"}. Tap to open full size.</p></div>
          <span className="pill"><Camera size={12} /> {photos.length}</span></div>
        {photos.length ? <div className="photo-picker">{photos.map((url, index) => (
          <a className="photo-thumb photo-thumb-lg" key={url} href={url} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={`Damage photo ${index + 1}`} />
          </a>))}</div> : <p className="estimate-message">No photos on this estimate.</p>}
        <AddEstimatePhotos estimateId={estimateId} count={photos.length} onAdded={load} />
        <div className="notice" style={{ marginTop: 12 }}><Sparkles size={12} /> {aiOff
          ? "AI damage review isn't switched on yet (no vision model configured), so no repair lines were suggested. Add the lines below from the photos."
          : ai_notes || `AI suggested ${estimate.lines.length} repair line${estimate.lines.length === 1 ? "" : "s"}. Check each against the photos.`}</div>
        {photos.length > 0 && <div className="estimate-actions">
          <button className="button-primary" type="button" onClick={() => void runReview()} disabled={reviewing}>
            <RefreshCw size={14} />{reviewing ? "Reviewing photos…" : "Run AI review"}</button>
          {photos.length > 12 && <p className="estimate-message">AI review uses the 12 most recently added photos. All photos remain available for manual review.</p>}
          {reviewMessage && <p className="estimate-message" role="status">{reviewMessage}</p>}
        </div>}
      </section>

      <EstimateBuilder key={estimate.updated_at || estimate.id} estimate={{ id: estimate.id, jobId: estimate.job_id, vehicle, lines: estimate.lines || [], storageDays: estimate.storage_days || 0 }} />
    </main>
  );
}
