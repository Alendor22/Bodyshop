# Bodyshop

React and TypeScript operations workspace for incident monitoring, customer intake, preliminary estimate pricing, cooperative-shop routing, and work tracking.

## Workflow foundation

- GitHub Actions polls the NJ511 Active Incidents RSS endpoint every five minutes and calls a secured Node.js route.
- The route filters likely collisions and disabled vehicles around the configured 07105 center point, adds an optional LLM summary, and upserts public incident data into Supabase.
- An incident is a staff review lead, not a repair job. A customer request and explicit consent are required before the platform creates a job or shares contact and vehicle information.
- New jobs are assigned to the central hub. The router selects a cooperative partner by service type, coverage ZIP, available capacity, and priority. If no partner matches, the job remains in the hub queue.
- Zustand manages React workspace state. Supabase/Postgres stores durable incidents, jobs, assignments, and status history.
- The LLM may suggest damage lines and summarize feed text. Estimate calculations require sourced line prices and use deterministic arithmetic.

## Pricebook

The supplied estimate sets body labor at $50/hour, mechanical labor at $55/hour, storage at $170/day, documentation at $150, and tax at 6.625%. Paint/material rates and fee taxability are configurable. The calculator taxes taxable items once; have the shop confirm fee taxability before customer use.

Use licensed estimating or parts data, or a vendor quote, for part prices and repair operations. Store provider, part number or operation reference, amount, and lookup date with each priced line. Do not treat LLM output alone as a price source.

Mitchell RepairCenter documents an API partner network with separate Repair, Parts, and Paint access. Access is permission-based. CCC ONE offers estimating and supplier-network workflows; its Secure Share product supports registered third-party integrations using CIECA BMS. Parts catalog APIs such as Epicor can support aftermarket part lookup but do not replace collision labor guides. Commercial data access may require account and integration approval.

## Environment setup

1. Create a Supabase project and run supabase/migrations/001_initial.sql.
2. Add variables from .env.example to Vercel. Keep SUPABASE_SERVICE_ROLE_KEY server-only.
3. Configure Clerk and allowlist staff IDs in STAFF_USER_IDS before opening the customer work queue.
4. Set INCIDENT_INGEST_SECRET in Vercel and add the matching INCIDENT_INGEST_URL and INCIDENT_INGEST_SECRET as GitHub Actions secrets.
5. Optionally configure an OpenAI-compatible LLM endpoint using LLM_BASE_URL, LLM_API_KEY, and LLM_MODEL.
6. Add member shops to cooperative_shops with services, ZIP coverage, capacity, priority, and contact details.
7. Connect an estimating/parts data provider before relying on AI-assisted prices.

The default 07105 point is an approximate ZIP centroid. Configure exact shop coordinates and the radius before production use.

## Limits

NJ511 is a public roadway incident feed, not a 911 dispatch feed. Coverage and timing depend on the roads and agencies represented. The LLM does not infer a person, a damaged vehicle, or a request for service from an alert. A co-op assignment is not a tow-company dispatch; connect a contracted provider separately.

GitHub scheduled workflows have a five-minute minimum and can be delayed under load. Use a production scheduler with minute-level timing if lower latency is needed.

## Local development

Use Node.js 20 or newer.

- npm install
- npm run dev

Set up the environment file from .env.example before using database-backed workflows.
