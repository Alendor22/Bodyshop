export type CooperativeShop = {
  id: string;
  name: string;
  is_hub: boolean;
  active: boolean;
  service_types: string[];
  coverage_zips: string[];
  open_jobs: number;
  capacity: number;
  priority: number;
};

export type RoutingRequest = { service_type: string; pickup_zip: string };

export function choosePartner(request: RoutingRequest, shops: CooperativeShop[]) {
  const zip = request.pickup_zip.trim();
  const candidates = shops
    .filter((shop) => shop.active && !shop.is_hub)
    .filter((shop) => shop.service_types.includes(request.service_type))
    .filter((shop) => shop.open_jobs < shop.capacity)
    .filter((shop) => shop.coverage_zips.includes("*") || shop.coverage_zips.includes(zip))
    .sort((a, b) => {
      const utilizationA = a.capacity ? a.open_jobs / a.capacity : 1;
      const utilizationB = b.capacity ? b.open_jobs / b.capacity : 1;
      return utilizationA - utilizationB || b.priority - a.priority || a.name.localeCompare(b.name);
    });
  return candidates[0] || null;
}

export function routeDisposition(partner: CooperativeShop | null) {
  return partner
    ? { status: "pending_partner_acceptance", reason: "Service, coverage ZIP, and open capacity matched." }
    : { status: "hub_queue", reason: "No active partner matched; retained at the central shop." };
}
