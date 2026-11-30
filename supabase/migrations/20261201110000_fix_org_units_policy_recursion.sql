-- Fix: "infinite recursion detected in policy for relation org_units".
-- The WITH CHECK of "Users manage own org units" queried org_units itself to
-- validate parent_id, which makes Postgres apply the same policy recursively.
-- The parent check now lives in a SECURITY DEFINER function (no RLS inside).

create or replace function public.valid_parent_unit(p_parent_id uuid, p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_parent_id is null
      or exists (
        select 1 from public.org_units
        where id = p_parent_id
          and company_id = p_company_id
          and user_id = auth.uid()
      );
$$;
revoke all on function public.valid_parent_unit(uuid, uuid) from public, anon;
grant execute on function public.valid_parent_unit(uuid, uuid) to authenticated;

drop policy if exists "Users manage own org units" on public.org_units;
create policy "Users manage own org units"
  on public.org_units for all to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and public.owns_company(company_id)
    and public.valid_parent_unit(parent_id, company_id)
  );
