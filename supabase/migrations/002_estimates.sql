create table if not exists public.estimates (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.jobs(id) on delete set null,
  vehicle jsonb not null default '{}'::jsonb,
  lines jsonb not null default '[]'::jsonb,
  totals jsonb not null default '{}'::jsonb,
  selection_model text not null default '',
  status text not null default 'draft' check (status in ('draft','preliminary','approved','sent','superseded')),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists estimates_job_created_idx on public.estimates(job_id, created_at desc);
alter table public.estimates enable row level security;
