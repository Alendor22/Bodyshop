-- Keep storage days on the estimate so a reopened estimate restores its storage charge.
alter table public.estimates add column if not exists storage_days integer not null default 0;

-- At most one automatic (customer-upload) estimate per work order. The completion route
-- claims it by inserting first; a concurrent or repeated call hits this index and stops,
-- so the photo review (and its model cost) runs once. Staff-created estimates use other
-- sources and are not limited.
create unique index if not exists estimates_one_customer_photo_estimate
  on public.estimates (job_id) where source = 'customer_photos';
