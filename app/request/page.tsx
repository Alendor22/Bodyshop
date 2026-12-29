import type { Metadata } from "next";
import { RequestForm } from "@/components/request-form";

export const metadata: Metadata = { title: "Request repair · Precise Line 1 Auto Body" };

export default async function RequestPage({ searchParams }: { searchParams: Promise<{ incident?: string }> }) {
  const { incident } = await searchParams;
  const incidentId = typeof incident === 'string' && /^[a-f0-9]{64}$/.test(incident) ? incident : undefined;
  return (
    <main className="public-page">
      <div className="public-card">
        <div className="eyebrow">Precise Line 1 Auto Body · Newark, NJ</div>
        <h1>Request a repair estimate</h1>
        <p className="panel-subtitle">Tell us about the vehicle and add photos of the damage. A shop estimator reviews every request before you get a price.</p>
        <RequestForm incidentId={incidentId} />
      </div>
    </main>
  );
}
