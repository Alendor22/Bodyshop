-- Link estimates to the photo review that started them, so uploading damage photos
-- creates a draft estimate staff can open directly.
alter table public.estimates add column if not exists photo_review_id uuid references public.photo_reviews(id) on delete set null;
alter table public.estimates add column if not exists source text not null default 'manual';
create index if not exists estimates_photo_review_idx on public.estimates (photo_review_id);
create index if not exists estimates_created_at_idx on public.estimates (created_at desc);
