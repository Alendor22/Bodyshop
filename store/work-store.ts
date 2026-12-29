"use client";

import { create } from "zustand";

export type Incident = {
  source_event_id: string;
  title: string;
  description: string;
  category: string;
  source_url: string | null;
  occurred_at: string | null;
  distance_miles: number | null;
  ai_summary: string | null;
};

export type WorkOrder = {
  id: string;
  source_incident_id?: string | null;
  customer_name: string;
  vehicle_summary: string;
  service_type: string;
  status: string;
  assigned_shop_name: string | null;
  created_at: string;
  estimate_id?: string | null;
  photo_count?: number;
};

export type View = "overview" | "incidents" | "jobs" | "estimates" | "cooperative";

// Lines suggested from damage photos, handed to the estimate pricing desk.
export type SuggestedEstimateLine = {
  description: string;
  kind: "body" | "mechanical" | "paint" | "part" | "material";
  quantity: number;
  confidence: "medium" | "low";
};
export type EstimateImport = { id: number; jobId: string | null; lines: SuggestedEstimateLine[] };
type WorkState = {
  activeView: View;
  incidents: Incident[];
  jobs: WorkOrder[];
  loading: boolean;
  lastPulledAt: string | null;
  refreshedAt: string | null;
  jobsLocked: boolean;
  estimateImport: EstimateImport | null;
  setActiveView: (view: View) => void;
  importEstimateLines: (payload: Omit<EstimateImport, "id">) => void;
  loadWorkspace: (options?: { pullFeed?: boolean }) => Promise<void>;
};

export const useWorkStore = create<WorkState>((set) => ({
  activeView: "overview",
  incidents: [],
  jobs: [],
  loading: false,
  lastPulledAt: null,
  refreshedAt: null,
  jobsLocked: false,
  estimateImport: null,
  setActiveView: (activeView) => set({ activeView }),
  importEstimateLines: (payload) => set({ estimateImport: { ...payload, id: Date.now() } }),
  loadWorkspace: async (options) => {
    set({ loading: true });
    const loadIncidents = async () => {
      const response = await fetch("/api/incidents", { cache: "no-store" }).catch(() => null);
      const payload = response?.ok ? await response.json() : null;
      if (payload) set({
        incidents: Array.isArray(payload.incidents) ? payload.incidents : [],
        lastPulledAt: typeof payload.last_pulled_at === "string" ? payload.last_pulled_at : null
      });
    };
    const loadJobs = async () => {
      const response = await fetch("/api/jobs", { cache: "no-store" }).catch(() => null);
      const payload = response?.ok ? await response.json() : { jobs: [] };
      set({ jobs: Array.isArray(payload.jobs) ? payload.jobs : [], jobsLocked: !response?.ok });
    };
    // Work orders and the stored incident list show straight away; the live NJ511 pull (staff only,
    // skipped server-side if checked < 2 min ago) runs alongside and reloads incidents when done.
    const pullFeed = options?.pullFeed
      ? fetch("/api/incidents/refresh", { method: "POST", cache: "no-store" }).then((response) => response.ok ? loadIncidents() : undefined).catch(() => undefined)
      : Promise.resolve();
    await Promise.all([loadJobs(), loadIncidents(), pullFeed]);
    set({ loading: false, refreshedAt: new Date().toISOString() });
  }
}));
