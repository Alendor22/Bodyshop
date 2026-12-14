create extension if not exists pgcrypto;

create table if not exists public.cooperative_shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  is_hub boolean not null default false,
  active boolean not null default true,
  address text not null default '',
  phone text not null default '',
  service_types text[] not null default '{}',
  coverage_zips text[] not null default '{}',
  open_jobs integer not null default 0,
  capacity integer not null default 0,
  priority integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists one_central_hub on public.cooperative_shops (is_hub) where is_hub = true;

insert into public.cooperative_shops (name,is_hub,active,address,phone,service_types,coverage_zips,capacity,priority)
values ('Precise Line 1 Auto Body',true,true,'57 Malvern Street, Newark, NJ 07105','(973) 679-6854',
  array['collision','mechanical','glass','paint','tow'],array['07105'],100,100)
on conflict do nothing;

create table if not exists public.traffic_incidents (
  source_event_id text primary key,
  title text not null,
  description text not null default '',
  source_url text,
  occurred_at timestamptz,
  latitude double precision,
  longitude double precision,
  category text not null,
  distance_miles double precision,
  ai_summary text,
  ai_confidence double precision,
  ai_model text,
  human_review_required boolean not null default true,
  last_seen_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  phone text not null,
  vehicle_summary text not null,
  service_type text not null,
  pickup_zip text not null,
  request_notes text not null default '',
  share_with_cooperative boolean not null default false,
  customer_authorized_at timestamptz,
  assigned_shop_id uuid references public.cooperative_shops(id),
  assigned_shop_name text,
  status text not null default 'hub_queue',
  routing_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.job_assignment_events (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  assigned_shop_id uuid references public.cooperative_shops(id),
  assignment_type text not null,
  reason text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists public.job_status_events (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  status text not null,
  note text not null default '',
  actor_user_id text not null,
  created_at timestamptz not null default now()
);

alter table public.cooperative_shops enable row level security;
alter table public.traffic_incidents enable row level security;
alter table public.jobs enable row level security;
alter table public.job_assignment_events enable row level security;
alter table public.job_status_events enable row level security;
