import type { Metadata } from "next";
import { EstimatePage } from "@/components/estimate-page";

export const metadata: Metadata = { title: "Estimate · Bodyshop" };

export default async function Page({ params }: { params: Promise<{ estimateId: string }> }) {
  const { estimateId } = await params;
  return <EstimatePage estimateId={estimateId} />;
}
