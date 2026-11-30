-- Lock down user_tokens / token_transactions so balances and roles can only
-- change server-side, and add the RPCs the server uses instead.
--
-- Before this migration, "Users can update own token state" and
-- "Users can update own tokens" let any signed-in user UPDATE every column of
-- their own row (free_tokens, paid_tokens, mayar_*, role) straight from the
-- browser. Users could also INSERT arbitrary token_transactions rows.

-- 1. user_tokens: users may only READ their own row. Admin policies stay.
drop policy if exists "Users can update own token state" on public.user_tokens;
drop policy if exists "Users can update own tokens"      on public.user_tokens;
drop policy if exists "Users can insert own token state" on public.user_tokens;
drop policy if exists "Users can insert own tokens"      on public.user_tokens;

-- 2. token_transactions: only server code writes history now.
drop policy if exists "Users can insert own token transactions" on public.token_transactions;
drop policy if exists "Users can insert their own transactions" on public.token_transactions;

-- Per-bucket breakdown of a SPEND, so a failed generation can be refunded exactly.
alter table public.token_transactions add column if not exists metadata jsonb;

-- Pin search_path on the existing SECURITY DEFINER helpers.
alter function public.is_admin() set search_path = public;
alter function public.handle_new_user() set search_path = public;

-- 3. ensure_my_token_row(): replaces the client-side INSERT on first login and
--    the client-side email "self-heal" UPDATE. Takes no input from the caller.
create or replace function public.ensure_my_token_row()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into public.user_tokens (user_id, email)
  values (v_uid, v_email)
  on conflict (user_id) do update
    set email = excluded.email
    where public.user_tokens.email is distinct from excluded.email;
end;
$$;

revoke all on function public.ensure_my_token_row() from public, anon;
grant execute on function public.ensure_my_token_row() to authenticated;

-- 4. spend_tokens(): server-side replica of deductTokens() in
--    services/tokenServiceCloud.ts. Order: free -> Mayar credit
--    (mayar_last_balance - mayar_spent_tokens) -> legacy paid_tokens.
--    Locks the row so concurrent requests can't double-spend.
create or replace function public.spend_tokens(
  p_user_id     uuid,
  p_amount      integer default 1,
  p_description text    default 'Generated KPIs'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r             public.user_tokens%rowtype;
  v_mayar_avail integer;
  v_total       integer;
  v_rem         integer;
  v_free        integer := 0;
  v_mayar       integer := 0;
  v_paid        integer := 0;
  v_tx          uuid;
begin
  if p_amount is null or p_amount < 1 then
    raise exception 'invalid amount';
  end if;

  select * into r from public.user_tokens where user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_account', 'balance', 0);
  end if;

  v_mayar_avail := greatest(0, coalesce(r.mayar_last_balance, 0) - coalesce(r.mayar_spent_tokens, 0));
  v_total := coalesce(r.free_tokens, 0) + v_mayar_avail + coalesce(r.paid_tokens, 0);

  if v_total < p_amount then
    return jsonb_build_object('ok', false, 'reason', 'insufficient_tokens', 'balance', v_total);
  end if;

  v_rem   := p_amount;
  v_free  := least(v_rem, coalesce(r.free_tokens, 0)); v_rem := v_rem - v_free;
  v_mayar := least(v_rem, v_mayar_avail);              v_rem := v_rem - v_mayar;
  v_paid  := v_rem;

  update public.user_tokens
     set free_tokens        = coalesce(free_tokens, 0) - v_free,
         mayar_spent_tokens = coalesce(mayar_spent_tokens, 0) + v_mayar,
         paid_tokens        = coalesce(paid_tokens, 0) - v_paid
   where user_id = p_user_id;

  insert into public.token_transactions (user_id, amount, type, description, metadata)
  values (p_user_id, -p_amount, 'SPEND', coalesce(p_description, 'Generated KPIs'),
          jsonb_build_object('free', v_free, 'mayar', v_mayar, 'paid', v_paid))
  returning id into v_tx;

  return jsonb_build_object('ok', true, 'transaction_id', v_tx, 'balance', v_total - p_amount);
end;
$$;

-- 5. refund_spend(): undo one SPEND exactly (used when the model call fails).
--    Deletes the SPEND row so history shows nothing was charged.
create or replace function public.refund_spend(p_transaction_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.token_transactions%rowtype;
begin
  select * into t from public.token_transactions
   where id = p_transaction_id and type = 'SPEND'
   for update;
  if not found then
    return false;
  end if;

  update public.user_tokens
     set free_tokens        = coalesce(free_tokens, 0) + coalesce((t.metadata->>'free')::int, 0),
         mayar_spent_tokens = greatest(0, coalesce(mayar_spent_tokens, 0) - coalesce((t.metadata->>'mayar')::int, 0)),
         paid_tokens        = coalesce(paid_tokens, 0) + coalesce((t.metadata->>'paid')::int, 0)
   where user_id = t.user_id;

  delete from public.token_transactions where id = t.id;
  return true;
end;
$$;

-- 6. record_mayar_balance(): replaces the client-side write of
--    mayar_last_balance + "Mayar TopUp (sync)" history row. Called by the
--    mayar-balance edge function with the balance it fetched from Mayar.
create or replace function public.record_mayar_balance(p_user_id uuid, p_balance integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last integer;
  v_new  integer := greatest(0, coalesce(p_balance, 0));
begin
  select coalesce(mayar_last_balance, 0) into v_last
    from public.user_tokens where user_id = p_user_id for update;
  if not found or v_new = v_last then
    return;
  end if;

  if v_new > v_last then
    insert into public.token_transactions (user_id, amount, type, description)
    values (p_user_id, v_new - v_last, 'PURCHASE',
            format('Mayar TopUp (sync): +%s Credit (balance %s→%s)', v_new - v_last, v_last, v_new))
    on conflict do nothing;
  end if;

  update public.user_tokens set mayar_last_balance = v_new where user_id = p_user_id;
end;
$$;

-- spend / refund / record_mayar_balance are server-only (service_role).
revoke all on function public.spend_tokens(uuid, integer, text)       from public, anon, authenticated;
revoke all on function public.refund_spend(uuid)                      from public, anon, authenticated;
revoke all on function public.record_mayar_balance(uuid, integer)     from public, anon, authenticated;
grant execute on function public.spend_tokens(uuid, integer, text)    to service_role;
grant execute on function public.refund_spend(uuid)                   to service_role;
grant execute on function public.record_mayar_balance(uuid, integer)  to service_role;
