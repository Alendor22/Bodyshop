# Bodyshop

React, TypeScript, and Node.js operations workspace for local incident monitoring, customer intake, preliminary estimates, cooperative routing, and shop work tracking.

## Estimate pricing now

The estimate screen works without a licensed estimating provider. Enter labor hours and apply the supplied shop rate card; enter part, material, and custom fee amounts from the shop estimate or a supplier quote. Storage and documentation use the supplied estimate defaults. Save preliminary drafts for staff review.

An optional eBay Browse API connector compares current fixed-price listings for parts and materials. It searches by part number when available and only treats a result as compatible when the listing title contains that exact part number. Other marketplace results are not automatically assigned. eBay listings are asking prices, not sold prices, OEM fitment confirmation, collision-estimating guide values, or insurance estimates. Review condition, fitment, shipping, taxes, and current availability before using a result.

To enable eBay comparison, create an eBay developer application and add EBAY_CLIENT_ID and EBAY_CLIENT_SECRET as server-only Vercel environment variables. The adapter uses the eBay application OAuth flow. You do not need to configure PRICEBOOK_COMPARE_URL or purchase a licensed estimating adapter for the manual workflow.

The optional Hugging Face model can choose only from returned compatible source candidates. It cannot create or edit prices, labor hours, part numbers, or source links. When no candidates exist, estimates use the entered shop figures and mark lines for review.

## Supplied shop rate card

Precise Line 1 Auto Body, 57 Malvern Street, Newark, NJ 07105. Body labor $50/hour; mechanical labor $55/hour; storage $170/day; documentation $150; tax 6.625%. Configure paint labor and taxability for each fee with the shop.

## Remaining setup

1. Create Supabase and run migrations 001_initial.sql and 002_estimates.sql.
2. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to Vercel.
3. Configure Clerk; add the publishable key, secret key, and staff IDs to Vercel.
4. Add INCIDENT_INGEST_SECRET in Vercel and the matching INCIDENT_INGEST_URL and INCIDENT_INGEST_SECRET as GitHub Actions secrets.
5. Add cooperative member shops to Supabase with services, ZIP coverage, capacity, and contact details.
6. Confirm paint rate and fee taxability. Add eBay developer credentials only if public marketplace comparisons are wanted.

NJ511 is a public roadway feed rather than a 911 dispatch feed and can be delayed or omit local roads. A traffic alert never creates a repair job. Customer consent is required before sharing a vehicle request through the cooperative. A partner assignment is not a tow dispatch.

Photo-based damage analysis, telephone answering, appointment booking, insurance claim document exchange, and customer/insurer-facing final estimates still need their separate integrations and review workflow. Photo estimates must not represent hidden damage or a final repair cost as confirmed.
