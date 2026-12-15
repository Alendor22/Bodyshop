-- Reference part prices researched from named retailers, used for testing when no live price
-- source (licensed pricebook or eBay) is configured. Every row keeps its retailer, URL and the
-- date it was checked, so a price on an estimate always points back to where it came from.
create table if not exists public.reference_prices (
  id uuid primary key default gen_random_uuid(),
  make text not null,
  model text not null,
  year_from int not null,
  year_to int not null,
  part_key text not null,           -- bumper_cover, headlight, fender, grille, hood, ...
  side text check (side in ('left', 'right')),
  position text check (position in ('front', 'rear')),
  description text not null,
  part_number text,
  unit_price numeric(10,2) not null check (unit_price >= 0),
  condition text not null default 'new_oem',
  source text not null,
  source_reference text not null,
  checked_at timestamptz not null,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (year_from <= year_to)
);

create index if not exists reference_prices_lookup_idx
  on public.reference_prices (lower(make), lower(model), part_key) where active;

alter table public.reference_prices enable row level security;
