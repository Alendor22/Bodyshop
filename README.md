# Bodyshop

React, TypeScript, and Node.js operations workspace for incident monitoring, customer intake, preliminary estimates, cooperative routing, and shop work tracking.

## Workflow

- GitHub Actions polls NJ511 Active Incidents every five minutes and calls a secured Node.js route.
- Feed entries are staff leads only; they do not create a repair job or share customer details.
- A customer request and explicit consent are required before routing work through Precise Line 1 Auto Body as the cooperative hub.
- Zustand drives React state; Supabase stores incidents, jobs, estimates, assignments, and status history.

## AI-assisted estimate pricing

The estimate screen compares repair operations and parts against a configured licensed pricebook adapter. The Hugging Face model can select only a candidate ID returned by that provider. It cannot create or modify prices, labor times, part numbers, fitment, or source references. If the model is unavailable, a deterministic comparator selects only compatible exact/likely candidates. Staff can change the selection.

Provider labor-guide results supply operation hours; Bodyshop applies the shop rates: $50 body, $55 mechanical, and paint configured separately. Parts/material prices come from sourced candidates. Storage ($170/day), documentation ($150), custom fees, and tax (6.625%) use the rate card. Tax is calculated once over taxable lines; storage and documentation fee taxability are configurable. Estimates remain drafts and require shop review before sharing with a customer, insurer, or partner.

### Pricebook adapter

This repository defines a shop-controlled adapter contract, not a live Mitchell, CCC, or Epicor integration. Configure PRICEBOOK_COMPARE_URL and PRICEBOOK_API_KEY for an adapter that accepts a POST containing vehicle and lines and returns provider plus candidate records. Each candidate includes candidate_id, line_id, description, optional part number, unit_price for parts/materials or labor_hours for operations, source, source_reference, ISO checked_at, confidence, match_quality, compatibility, and availability.

Mitchell RepairCenter offers a permission-based partner API for Repair, Parts, and Paint. CCC supports collision estimating and registered third-party interchange. Epicor Catalog offers vehicle and parts lookup. Obtain the required account, API access, and license before connecting any provider.

## Customer requests and damage photos

- Customers submit requests at `/request` (public, no account). They must consent to sharing with the cooperative, and they can attach up to 8 damage photos. Public intake rejects submissions that fill a hidden honeypot field and allows INTAKE_LIMIT_PER_PHONE requests per INTAKE_WINDOW_MINUTES.
- The intake response includes a one-time photo upload token, stored hashed and valid for PHOTO_UPLOAD_TOKEN_HOURS. The request page uses it to attach photos to the new work order.
- Staff open **Estimates → Damage photos** and pick a work order (its customer photos are included automatically), add shop photos if needed, and run the review. A vision model (LLM_VISION_MODEL, or LLM_MODEL if unset) suggests repair lines and hours or quantities. It never suggests prices. Staff edit the lines and send them to the pricing desk, where the licensed pricebook sources every price.
- Browsers resize photos to about 1800px JPEG and upload directly to the private `damage-photos` Supabase Storage bucket through short-lived signed URLs. Photos never pass through a Vercel function and its request-size limit. Customers cannot trigger the AI review.

## Cooperative routing

New jobs go to the partner that offers the service, covers the pickup ZIP, and has capacity left, choosing the lowest utilization, then the highest priority, then by name. If no partner matches, the job stays in the hub queue. A database trigger (migration 003) keeps each shop's open_jobs count in sync as jobs are created, reassigned, completed, or cancelled.

## Supplied shop rate card

Precise Line 1 Auto Body, 57 Malvern Street, Newark, NJ 07105. Body labor $50/hour; mechanical labor $55/hour; storage $170/day; documentation $150; tax 6.625%. Configure paint labor and fee taxability with the shop.

## Setup

1. Create Supabase and run migrations 001 through 004 in order (004 creates the private damage-photos bucket).
2. Add .env.example settings in Vercel. Keep Supabase service role, pricebook API key, and HF token server-only.
3. Configure Clerk and allowlist staff IDs.
4. Add the matching incident URL/secret to GitHub Actions secrets.
5. Connect a licensed estimator/parts source using the documented adapter, then configure the PRICEBOOK settings.
6. Optionally configure HF_TOKEN, HF_PRICE_MATCH_MODEL, and HF_BASE_URL for model candidate ranking.
7. Add cooperative shops in Supabase with services, ZIPs, capacity, and contact details.

NJ511 is a roadway feed rather than a 911 dispatch feed and may be delayed or omit local roads. A partner assignment is not a tow dispatch. Photo-based damage requires estimator inspection; this workflow prices supplied repair lines and does not establish hidden damage or final repair cost. Use Node.js 20 or newer. `npm test` runs the routing, intake, and pricing tests; CI also runs the type check and build.
