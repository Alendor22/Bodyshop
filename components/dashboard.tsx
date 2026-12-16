"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { EstimateBuilder } from "@/components/estimate-builder";
import { PhotoReview } from "@/components/photo-review";
import { Activity, AlertTriangle, BriefcaseBusiness, Building2, Calculator, Camera, Clock3, ExternalLink, FileText, ClipboardList, MapPinned, RefreshCw, ShieldCheck } from "lucide-react";
import { Show, UserButton } from "@clerk/nextjs";
import { useWorkStore } from "@/store/work-store";

const navigation = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "incidents", label: "Incident watch", icon: MapPinned },
  { id: "jobs", label: "Work orders", icon: BriefcaseBusiness },
  { id: "estimates", label: "Estimates", icon: Calculator },
  { id: "cooperative", label: "Co-op shops", icon: Building2 }
] as const;

function StatCard({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: typeof Activity }) {
  return <section className="stat-card"><div className="stat-label"><span>{label}</span><Icon size={15} /></div><div className="stat-value">{value}</div><div className="stat-note">{note}</div></section>;
}

// Open a work order's estimate, or create one from its photos and go straight to it.
function EstimateAction({ jobId, estimateId, photoCount }: { jobId: string; estimateId: string | null; photoCount: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (estimateId) return <a className="button-secondary compact" href={`/estimates/${estimateId}`}><FileText size={13} />Estimate</a>;
  if (!photoCount) return null;
  async function create() {
    setBusy(true); setFailed(false);
    const response = await fetch("/api/estimates/analyze", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job_id: jobId })
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (response?.ok && payload?.estimate_id) router.push(`/estimates/${payload.estimate_id}`);
    else { setBusy(false); setFailed(true); }
  }
  return <button className="button-primary compact" onClick={() => void create()} disabled={busy} title={failed ? "Couldn't create the estimate. Try again." : undefined}>
    <Camera size={13} />{busy ? "Creating…" : failed ? "Retry estimate" : `Create estimate (${photoCount} photos)`}</button>;
}

export function Dashboard({ clerkEnabled = false }: { clerkEnabled?: boolean }) {
  const activeView = useWorkStore((state) => state.activeView);
  const setActiveView = useWorkStore((state) => state.setActiveView);
  const incidents = useWorkStore((state) => state.incidents);
  const jobs = useWorkStore((state) => state.jobs);
  const jobsLocked = useWorkStore((state) => state.jobsLocked);
  const loadWorkspace = useWorkStore((state) => state.loadWorkspace);
  const loading = useWorkStore((state) => state.loading);
  const lastPulledAt = useWorkStore((state) => state.lastPulledAt);
  useEffect(() => { void loadWorkspace({ pullFeed: true }); }, [loadWorkspace]);

  const openJobs = jobs.filter((job) => !["completed", "cancelled"].includes(job.status)).length;
  const pendingReview = jobs.filter((job) => ["hub_queue", "new", "pending_partner_acceptance"].includes(job.status)).length;
  const incidentView = activeView === "incidents" || activeView === "overview";
  const jobView = activeView === "jobs" || activeView === "overview";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">PL</div><div>Bodyshop<small>Cooperative operations</small></div></div>
        <div className="nav-label">Workspace</div>
        <nav className="nav-list" aria-label="Main navigation">
          {navigation.map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={"nav-button " + (activeView === item.id ? "active" : "")} onClick={() => setActiveView(item.id)}><Icon size={16} />{item.label}</button>;
          })}
        </nav>
        <div className="sidebar-footer"><ShieldCheck size={15} />Customer requests require consent before details are shared with the cooperative. An incident feed entry alone never creates a repair job.</div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <div><div className="eyebrow">Precise Line 1 Auto Body · Newark, NJ</div><h1>{navigation.find((item) => item.id === activeView)?.label}</h1></div>
          <div className="top-actions">
            <button className="button-secondary" disabled={loading} onClick={() => void loadWorkspace({ pullFeed: true })}><RefreshCw size={14} className={loading ? "spin" : undefined} />{loading ? "Refreshing…" : "Refresh"}</button>
            {lastPulledAt && <span className="updated-stamp">NJ511 checked {new Date(lastPulledAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>}
            <a className="button-secondary" href="/request" target="_blank" rel="noreferrer"><ExternalLink size={14} />Customer request page</a>
            <a className="button-secondary" href="/api/health">System status</a>
            {clerkEnabled && <>
              <Show when="signed-out"><a className="button-primary" href="/sign-in?redirect_url=/">Staff sign in</a></Show>
              <Show when="signed-in"><UserButton /></Show>
            </>}
          </div>
        </header>
        <div className="notice">NJ511 events enter the staff queue. A driver request and authorization create a job; the system then matches it to a partner by service, ZIP coverage, and capacity.</div>
        <div className="stats-grid">
          <StatCard label="Nearby incidents" value={String(incidents.length)} note="NJ511 · 10 mi default" icon={AlertTriangle} />
          <StatCard label="Open work orders" value={String(openJobs)} note="Across the shop network" icon={ClipboardList} />
          <StatCard label="Needs review" value={String(pendingReview)} note="Hub queue or partner response" icon={Clock3} />
          <StatCard label="Partner directory" value="Ready" note="Configure member shops in Supabase" icon={Building2} />
        </div>
        <div className="content-grid">
          {incidentView && <section className="panel">
            <div className="panel-header"><div><h2 className="panel-title">Local incident watch</h2><p className="panel-subtitle">Public NJ511 summaries near the configured 07105 center point</p></div><span className="feed-status"><span className="dot" />Feed monitor</span></div>
            {incidents.length ? <div className="incident-list">{incidents.slice(0, 8).map((item) => {
              const collision = item.category === "collision";
              return <article className="incident-card" key={item.source_event_id}>
                <div className="incident-icon"><AlertTriangle size={16} /></div>
                <div><div className="incident-name">{item.title}</div><div className="incident-description">{item.ai_summary || item.description}</div>
                  <div className="incident-meta">{item.distance_miles === null ? "Distance unavailable" : item.distance_miles.toFixed(1) + " mi from 07105"}{" · "}{item.occurred_at ? new Date(item.occurred_at).toLocaleString() : "Time not provided"}</div>
                  <a className="button-secondary compact" href={`/request?incident=${encodeURIComponent(item.source_event_id)}`} target="_blank" rel="noreferrer">Open referral form <ExternalLink size={13} /></a></div>
                <span className={"pill " + (collision ? "collision" : "review")}>{collision ? "Possible collision" : "Review"}</span>
              </article>;
            })}</div> : <div className="empty-state"><strong>No nearby incidents loaded</strong>Configure Supabase and the scheduled NJ511 polling workflow to populate this queue.</div>}
            <div className="footer-note">Feed entries may be delayed or incomplete. They do not confirm vehicle damage or a driver’s need for service.</div>
          </section>}
          {jobView && <section className="panel">
            <div className="panel-header"><div><h2 className="panel-title">Work queue</h2><p className="panel-subtitle">Hub intake, partner assignments, and repair status</p></div><span className="pill">{jobs.length} records</span></div>
            {jobsLocked ? <div className="empty-state"><strong>Staff sign-in required</strong>Sign in with an allowlisted staff account to see work orders and estimates.<div className="top-actions" style={{ marginTop: 10 }}><a className="button-primary" href="/sign-in?redirect_url=/">Sign in</a></div></div>
              : jobs.length ? <div className="queue-list">{jobs.slice(0, 8).map((job) => <div className="queue-row" key={job.id}>
                <div><div className="queue-name">{job.customer_name} · {job.vehicle_summary}</div><div className="queue-details">{job.source_incident_id && <span>Incident referral · </span>}{job.service_type} · {job.assigned_shop_name || "Hub review"} · {new Date(job.created_at).toLocaleDateString()}</div></div>
                <div className="queue-actions">
                  <span className={"pill " + (job.status === "hub_queue" ? "review" : "")}>{job.status.replaceAll("_", " ")}</span>
                  <EstimateAction jobId={job.id} estimateId={job.estimate_id || null} photoCount={job.photo_count || 0} />
                </div>
              </div>)}</div>
              : <div className="empty-state"><strong>No work orders yet</strong>Authorized customer requests enter the hub and are matched against cooperative-shop services and capacity.</div>}
          </section>}
        </div>
        {activeView === "estimates" && (jobsLocked
          ? <section className="panel" style={{ marginTop: 16 }}><div className="empty-state"><strong>Staff sign-in required</strong>Sign in with an allowlisted staff account to create and price estimates.<div className="top-actions" style={{ marginTop: 10 }}><a className="button-primary" href="/sign-in?redirect_url=/">Sign in</a></div></div></section>
          : <><PhotoReview /><EstimateBuilder /></>)}
        {activeView === "cooperative" && <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-header"><div><h2 className="panel-title">Cooperative routing</h2><p className="panel-subtitle">Service type, covered ZIP codes, current capacity, and priority determine the first match.</p></div><span className="pill">Hub + partners</span></div>
          <div className="empty-state"><strong>Partner directory is ready for setup</strong>Add member shops, approved services, coverage ZIP codes, capacity, contact, and assignment terms to the cooperative shop table.</div>
        </section>}
        {activeView === "overview" && <div className="footer-note">Estimate totals are calculated from sourced part/labor prices plus the shop rate card. LLM suggestions stay marked for estimator review.</div>}
      </main>
    </div>
  );
}
