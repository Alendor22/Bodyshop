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
    try {
      // Staff refresh pulls the live NJ511 feed first (the server skips it if pulled < 2 min ago;
      // signed-out visitors get 403 and just see the stored list).
      if (options?.pullFeed) await fetch("/api/incidents/refresh", { method: "POST", cache: "no-store" }).catch(() => null);
      const [incidentResponse, jobResponse] = await Promise.all([
        fetch("/api/incidents", { cache: "no-store" }),
        fetch("/api/jobs", { cache: "no-store" })
      ]);
      const incidentPayload = incidentResponse.ok ? await incidentResponse.json() : { incidents: [] };
      const jobPayload = jobResponse.ok ? await jobResponse.json() : { jobs: [] };
      set({
        incidents: Array.isArray(incidentPayload.incidents) ? incidentPayload.incidents : [],
        jobs: Array.isArray(jobPayload.jobs) ? jobPayload.jobs : [],
        jobsLocked: !jobResponse.ok,
        lastPulledAt: typeof incidentPayload.last_pulled_at === "string" ? incidentPayload.last_pulled_at : null,
        refreshedAt: new Date().toISOString(),
        loading: false
      });
    } catch {
      set({ loading: false });
    }
  }
}));
