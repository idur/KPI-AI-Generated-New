-- Company / organisation hierarchy and company strategy context.
-- Everything is per user (like My Library): a user only sees their own rows.
--
--   companies            name, industry, vision, mission
--   org_units            flexible tree inside a company (Direktorat > Departemen > Divisi > ...)
--   company_documents    RJPP / RKAP / strategy text (pasted or extracted from a text PDF)
--                        + an AI summary that generation actually reads
--   user_library         gains company_id / org_unit_id tags

-- ---------------------------------------------------------------- companies
create table if not exists public.companies (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 200),
  industry    text check (char_length(industry) <= 200),
  vision      text check (char_length(vision) <= 5000),
  mission     text check (char_length(mission) <= 10000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists companies_user_idx on public.companies (user_id, name);

alter table public.companies enable row level security;
drop policy if exists "Users manage own companies" on public.companies;
create policy "Users manage own companies"
  on public.companies for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop trigger if exists companies_updated_at on public.companies;
create trigger companies_updated_at before update on public.companies
  for each row execute function public.update_updated_at_column();

-- Helper for policies: does the caller own this company?
create or replace function public.owns_company(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.companies where id = p_company_id and user_id = auth.uid());
$$;
revoke all on function public.owns_company(uuid) from public, anon;
grant execute on function public.owns_company(uuid) to authenticated;

-- ---------------------------------------------------------------- org_units
create table if not exists public.org_units (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company_id  uuid not null references public.companies(id) on delete cascade,
  parent_id   uuid references public.org_units(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 200),
  level       text not null default 'Unit' check (char_length(level) between 1 and 60),
  description text check (char_length(description) <= 5000),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  check (parent_id is null or parent_id <> id)
);
create index if not exists org_units_company_idx on public.org_units (company_id, parent_id, sort_order);

alter table public.org_units enable row level security;
drop policy if exists "Users manage own org units" on public.org_units;
create policy "Users manage own org units"
  on public.org_units for all to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and public.owns_company(company_id)
    and (
      parent_id is null
      or exists (select 1 from public.org_units p where p.id = org_units.parent_id and p.company_id = org_units.company_id)
    )
  );

-- ---------------------------------------------------------- company_documents
create table if not exists public.company_documents (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company_id      uuid not null references public.companies(id) on delete cascade,
  kind            text not null default 'strategy' check (kind in ('rjpp', 'rkap', 'strategy', 'other')),
  title           text not null check (char_length(title) between 1 and 200),
  file_name       text,
  content         text not null check (char_length(content) between 1 and 600000),
  content_chars   integer generated always as (char_length(content)) stored,
  summary         text check (char_length(summary) <= 20000),
  summary_status  text not null default 'pending' check (summary_status in ('pending', 'running', 'done', 'error')),
  summary_error   text,
  summary_model   text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists company_documents_company_idx on public.company_documents (company_id, created_at);

alter table public.company_documents enable row level security;
drop policy if exists "Users manage own company documents" on public.company_documents;
create policy "Users manage own company documents"
  on public.company_documents for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and public.owns_company(company_id));

drop trigger if exists company_documents_updated_at on public.company_documents;
create trigger company_documents_updated_at before update on public.company_documents
  for each row execute function public.update_updated_at_column();

-- At most 10 strategy documents per company (summaries are paid by the app).
create or replace function public.company_documents_limit()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (select count(*) from public.company_documents where company_id = new.company_id) >= 10 then
    raise exception 'Maksimal 10 dokumen per perusahaan' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists company_documents_limit on public.company_documents;
create trigger company_documents_limit before insert on public.company_documents
  for each row execute function public.company_documents_limit();

-- ------------------------------------------------------------- user_library
alter table public.user_library
  add column if not exists company_id  uuid references public.companies(id) on delete set null,
  add column if not exists org_unit_id uuid references public.org_units(id) on delete set null;
create index if not exists user_library_company_idx on public.user_library (user_id, company_id);
