-- KPI generation jobs. The model call runs in a Netlify background function
-- (up to 15 min) instead of the synchronous request, which Netlify cuts off
-- before slow models finish. The browser polls its own job rows.

create table if not exists public.kpi_jobs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  status      text not null default 'pending'
              check (status in ('pending', 'running', 'done', 'error')),
  request     jsonb not null,           -- prompt inputs (server-written)
  result      jsonb,                    -- { items: [...] } when done
  error       text,
  model       text,
  spend_tx    uuid,                     -- token_transactions.id of the SPEND, for refunds
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists kpi_jobs_user_created_idx on public.kpi_jobs (user_id, created_at desc);
create index if not exists kpi_jobs_open_idx on public.kpi_jobs (status, created_at)
  where status in ('pending', 'running');

alter table public.kpi_jobs enable row level security;

-- Users can only read their own jobs; all writes come from the server (service_role).
drop policy if exists "Users can view own kpi jobs" on public.kpi_jobs;
create policy "Users can view own kpi jobs"
  on public.kpi_jobs for select to authenticated
  using (auth.uid() = user_id);

drop trigger if exists kpi_jobs_updated_at on public.kpi_jobs;
create trigger kpi_jobs_updated_at
  before update on public.kpi_jobs
  for each row execute function public.update_updated_at_column();
