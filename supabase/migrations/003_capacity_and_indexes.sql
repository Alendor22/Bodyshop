-- Keep cooperative_shops.open_jobs equal to the number of active jobs assigned to each shop,
-- so the router's capacity check reflects real load.

create or replace function public.job_is_open(status text) returns boolean
language sql immutable as $$
  select status not in ('completed', 'cancelled')
$$;

create or replace function public.sync_shop_open_jobs() returns trigger
language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.assigned_shop_id is not null and public.job_is_open(old.status) then
    update public.cooperative_shops set open_jobs = greatest(open_jobs - 1, 0) where id = old.assigned_shop_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.assigned_shop_id is not null and public.job_is_open(new.status) then
    update public.cooperative_shops set open_jobs = open_jobs + 1 where id = new.assigned_shop_id;
  end if;
  return null;
end;
$$;

drop trigger if exists jobs_sync_open_jobs on public.jobs;
create trigger jobs_sync_open_jobs
after insert or delete or update of status, assigned_shop_id on public.jobs
for each row execute function public.sync_shop_open_jobs();

-- One-time backfill for jobs created before this migration.
update public.cooperative_shops s
set open_jobs = coalesce(c.n, 0)
from (select s2.id, count(j.id) as n
      from public.cooperative_shops s2
      left join public.jobs j on j.assigned_shop_id = s2.id and public.job_is_open(j.status)
      group by s2.id) c
where c.id = s.id;

-- Query paths used by the dashboard, intake throttle, and incident feed.
create index if not exists jobs_created_at_idx on public.jobs (created_at desc);
create index if not exists jobs_phone_created_at_idx on public.jobs (phone, created_at desc);
create index if not exists jobs_assigned_shop_idx on public.jobs (assigned_shop_id);
create index if not exists traffic_incidents_occurred_at_idx on public.traffic_incidents (occurred_at desc nulls last);
create index if not exists job_status_events_job_idx on public.job_status_events (job_id, created_at desc);
create index if not exists job_assignment_events_job_idx on public.job_assignment_events (job_id, created_at desc);
