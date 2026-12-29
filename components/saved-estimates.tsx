"use client";
import { useEffect, useState } from "react";

type Saved = { id: string; vehicle: Record<string, unknown> | null; status: string; created_at: string };
export function SavedEstimates() {
  const [rows, setRows] = useState<Saved[]>([]);
  const [state, setState] = useState("loading");
  useEffect(() => {
    let active = true;
    fetch("/api/estimates", { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("load");
      const data = await response.json();
      if (active) { setRows(Array.isArray(data.estimates) ? data.estimates : []); setState("ready"); }
    }).catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, []);
  return <section className="panel" style={{ marginTop: 16 }}>
    <div className="panel-header"><h2 className="panel-title">Saved estimates</h2></div>
    {state === "loading" ? <p>Loading estimates…</p> : state === "error" ? <p role="alert">Could not load saved estimates. Refresh the page to retry.</p> :
      !rows.length ? <p>No saved estimates yet.</p> : <div className="queue-list">{rows.map(row => {
        const vehicle = row.vehicle || {};
        const name = [vehicle.year, vehicle.make, vehicle.model].filter(v => typeof v === "string" || typeof v === "number").join(" ") || String(vehicle.summary || "Vehicle details pending");
        return <div className="queue-row" key={row.id}><div><strong>{name}</strong>
          <div className="queue-details">{row.status} · {new Date(row.created_at).toLocaleString()}</div></div>
          <a className="button-secondary" href={`/estimates/${row.id}`}>Open estimate</a></div>;
      })}</div>}
  </section>;
}
