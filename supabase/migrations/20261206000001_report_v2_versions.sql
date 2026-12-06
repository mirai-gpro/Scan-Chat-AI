-- Independent V2 store, preserving V1 and its data.
create table if not exists diagnosis.report_v2_versions (
  id uuid primary key default gen_random_uuid(),
  diagnostic_user_id uuid not null,
  source_key text not null unique,
  selected_generation text,
  status text not null default 'queued' check (status in ('queued','processing','ready','needs_review','failed')),
  html text,
  generation jsonb,
  document jsonb,
  calls jsonb,
  timings jsonb,
  attempt_count integer not null default 0,
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  error text,
  constraint rv2_ready_document check (status <> 'ready' or (html is not null and document is not null))
);
create index if not exists rv2_user_recent_idx on diagnosis.report_v2_versions (diagnostic_user_id, completed_at desc);
alter table diagnosis.report_v2_versions enable row level security;
revoke all on diagnosis.report_v2_versions from anon, authenticated, public;
grant select, insert, update, delete on diagnosis.report_v2_versions to service_role;
