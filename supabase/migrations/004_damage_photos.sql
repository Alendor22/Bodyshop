-- Private bucket for vehicle damage photos. Browsers upload directly with short-lived signed
-- upload URLs issued by /api/estimates/uploads; nothing in this bucket is publicly readable.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('damage-photos', 'damage-photos', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do nothing;

-- AI damage review of a set of photos. Suggested lines feed the estimate pricing desk,
-- where the licensed pricebook supplies every price; nothing here is a price.
create table if not exists public.photo_reviews (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.jobs(id) on delete set null,
  created_by text not null,
  status text not null default 'uploading' check (status in ('uploading', 'analyzed')),
  photo_paths text[] not null default '{}',
  suggested_lines jsonb not null default '[]'::jsonb,
  ai_model text,
  ai_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists photo_reviews_job_idx on public.photo_reviews (job_id, created_at desc);
alter table public.photo_reviews enable row level security;

-- Photos attached to a job, from the customer's request or from shop staff.
create table if not exists public.job_photos (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  path text not null unique,
  uploaded_by text not null, -- 'customer' or a staff user id
  created_at timestamptz not null default now()
);
create index if not exists job_photos_job_idx on public.job_photos (job_id, created_at);
alter table public.job_photos enable row level security;

-- One-time customer upload capability returned with the intake response (stored hashed).
alter table public.jobs add column if not exists photo_upload_token_hash text;
alter table public.jobs add column if not exists photo_upload_expires_at timestamptz;
