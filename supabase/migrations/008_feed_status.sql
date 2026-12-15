-- When each external feed was last checked successfully, even if it returned nothing new.
create table if not exists public.feed_status (
  feed text primary key,
  last_pulled_at timestamptz not null,
  last_received int not null default 0
);
alter table public.feed_status enable row level security;
