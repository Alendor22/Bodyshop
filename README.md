# Bodyshop

React, TypeScript, and Node.js operations workspace for local incident monitoring, customer intake, preliminary estimates, cooperative routing, and shop work tracking.

## Estimate pricing now

The estimate screen works without a licensed estimating provider. Enter labor hours and apply the supplied shop rate card; enter part, material, and custom fee amounts from the shop estimate or a supplier quote. Storage and documentation use the supplied estimate defaults. Save preliminary drafts for staff review.

An optional eBay Browse API connector compares current fixed-price listings for parts and materials. It searches by part number when available and only treats a result as compatible when the listing title contains that exact part number. Other marketplace results are not automatically assigned. eBay listings are asking prices, not sold prices, OEM fitment confirmation, collision-estimating guide values, or insurance estimates. Review condition, fitment, shipping, taxes, and current availability before using a result.

To enable eBay comparison, create an eBay developer application and add EBAY_CLIENT_ID and EBAY_CLIENT_SECRET as server-only Vercel environment variables. The adapter uses the eBay application OAuth flow. You do not need to configure PRICEBOOK_COMPARE_URL or purchase a licensed estimating adapter for the manual workflow.

The optional Hugging Face model can choose only from returned compatible source candidates. It cannot create or edit prices, labor hours, part numbers, or source links. When no candidates exist, estimates use the entered shop figures and mark lines for review.

## Customer requests and damage photos

- Customers submit requests at `/request` (public, no account). They must consent to sharing with the cooperative, and they can attach up to 8 damage photos. Public intake rejects submissions that fill a hidden honeypot field and allows INTAKE_LIMIT_PER_PHONE requests per INTAKE_WINDOW_MINUTES.
- The intake response includes a one-time photo upload token, stored hashed and valid for PHOTO_UPLOAD_TOKEN_HOURS. The request page uses it to attach photos to the new work order.
- When a customer's photo uploads finish, the server reviews them and opens a draft estimate on the work order (once per work order). The customer only sees a confirmation. Staff find it under **Work orders → Estimate**, and a work order with photos but no estimate shows **Create estimate**.
- Staff open **Estimates → Start an estimate from photos** and pick a work order (its customer photos are included automatically), add shop photos if needed, and run the review. A vision model (LLM_VISION_MODEL, or LLM_MODEL if unset) suggests repair lines and hours or quantities. It never suggests prices. Uploading takes staff straight to the new estimate's page (`/estimates/<id>`) with the photos, the suggested lines, and the pricing desk, where the licensed pricebook sources every price.
- Browsers resize photos to about 1800px JPEG and upload directly to the private `damage-photos` Supabase Storage bucket through short-lived signed URLs. Photos never pass through a Vercel function and its request-size limit. Customers cannot trigger the AI review.

## Incident referrals

Staff can open a referral form from an incident card and share it with a customer who wants service. The customer supplies their own details and explicitly consents to cooperative sharing. Submitting the form validates the incident reference and links it to the work order. The existing router selects an active partner by service, ZIP and capacity or retains the job at the hub. Feed entries never create jobs or initiate contact. Apply migration 008 before deploying this workflow.

## Cooperative routing

New jobs go to the partner that offers the service, covers the pickup ZIP, and has capacity left, choosing the lowest utilization, then the highest priority, then by name. If no partner matches, the job stays in the hub queue. A database trigger (migration 003) keeps each shop's open_jobs count in sync as jobs are created, reassigned, completed, or cancelled.

## Supplied shop rate card

Precise Line 1 Auto Body, 57 Malvern Street, Newark, NJ 07105. Body labor $50/hour; mechanical labor $55/hour; storage $170/day; documentation $150; tax 6.625%. Configure paint labor and taxability for each fee with the shop.

## Remaining setup

1. Create Supabase and run all migrations in order (004 creates the private damage-photos bucket; 005 links estimates to their photos; 006 allows one automatic estimate per work order).
2. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to Vercel.
3. Configure Clerk; add the publishable key, secret key, and staff IDs to Vercel.
4. Add INCIDENT_INGEST_SECRET in Vercel and the matching INCIDENT_INGEST_SECRET as a GitHub Actions secret (the workflow already targets https://bodyshop-mu.vercel.app/api/incidents/ingest; set a repository variable INCIDENT_INGEST_URL only to change it).
5. Add cooperative member shops to Supabase with services, ZIP coverage, capacity, and contact details.
6. Confirm paint rate and fee taxability. Add eBay developer credentials only if public marketplace comparisons are wanted.
7. Optionally set LLM_VISION_MODEL (falls back to LLM_MODEL) for damage-photo review, and LLM_PRICE_MATCH_MODEL (falls back to LLM_MODEL) for price matching. When LLM_BASE_URL and LLM_API_KEY are set, all three AI features use that provider instead of Hugging Face.

NJ511 is a public roadway feed rather than a 911 dispatch feed and can be delayed or omit local roads. A traffic alert never creates a repair job. Customer consent is required before sharing a vehicle request through the cooperative. A partner assignment is not a tow dispatch.

Damage-photo review only suggests repair lines for the pricing desk; telephone answering, appointment booking, insurance claim document exchange, and customer/insurer-facing final estimates still need their separate integrations and review workflow. Photo estimates must not represent hidden damage or a final repair cost as confirmed.

Use Node.js 20 or newer. `npm test` runs the routing, intake, photo-review, and pricing tests; CI also runs the type check and build.

## Reference price list (testing)

When neither a licensed pricebook (`PRICEBOOK_COMPARE_URL` + `PRICEBOOK_API_KEY`) nor eBay (`EBAY_CLIENT_ID` + `EBAY_CLIENT_SECRET`) is configured, part lines are priced from the `reference_prices` table in Supabase (migration 007). Each row is a price researched from a named retailer, with its URL and the date it was checked, matched by make, model, year range, part (bumper cover, headlight, fender, grille, ...), side and front/rear. Lines for pieces of an assembly (brackets, reinforcements, bulbs, lower grilles, ...) are left for manual pricing. Matches are marked "likely" and still need staff review; a line with a part number only matches that part number. Add or deactivate rows in Supabase; once a live source is configured it takes over.
