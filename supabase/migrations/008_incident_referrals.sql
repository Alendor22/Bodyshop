-- Link a voluntarily submitted repair request to its public incident reference.
alter table public.jobs add column if not exists source_incident_id text
  references public.traffic_incidents(source_event_id) on delete set null;
create index if not exists jobs_source_incident_idx on public.jobs(source_incident_id)
  where source_incident_id is not null;
