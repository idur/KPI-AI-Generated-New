-- App-wide settings (e.g. which LLM model the KPI generator uses).
-- Any signed-in user can read; only admins can write.

create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.app_settings enable row level security;

drop policy if exists "Authenticated can read app settings" on public.app_settings;
create policy "Authenticated can read app settings"
  on public.app_settings for select to authenticated
  using (true);

drop policy if exists "Admins can insert app settings" on public.app_settings;
create policy "Admins can insert app settings"
  on public.app_settings for insert to authenticated
  with check (public.is_admin());

drop policy if exists "Admins can update app settings" on public.app_settings;
create policy "Admins can update app settings"
  on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins can delete app settings" on public.app_settings;
create policy "Admins can delete app settings"
  on public.app_settings for delete to authenticated
  using (public.is_admin());

-- Stamp who changed it and when.
create or replace function public.app_settings_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists app_settings_stamp on public.app_settings;
create trigger app_settings_stamp
  before insert or update on public.app_settings
  for each row execute function public.app_settings_stamp();

-- Default model (admin can change it in Admin → AI Model).
insert into public.app_settings (key, value)
values ('ai_model', to_jsonb('gemini/gemini-3.5-flash-lite'::text))
on conflict (key) do nothing;
