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
};

type View = "overview" | "incidents" | "jobs" | "estimates" | "cooperative";
type WorkState = {
  activeView: View;
  incidents: Incident[];
  jobs: WorkOrder[];
  loading: boolean;
  jobsLocked: boolean;
  setActiveView: (view: View) => void;
  loadWorkspace: () => Promise<void>;
};

export const useWorkStore = create<WorkState>((set) => ({
  activeView: "overview",
  incidents: [],
  jobs: [],
  loading: false,
  jobsLocked: false,
  setActiveView: (activeView) => set({ activeView }),
  loadWorkspace: async () => {
    set({ loading: true });
    try {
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
        loading: false
      });
    } catch {
      set({ loading: false });
    }
  }
}));
