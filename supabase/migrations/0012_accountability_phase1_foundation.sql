-- ============================================================================
-- PU Padosi - Accountability Layer Phase 1: Foundation
-- Tables: policy_config, loan_events, sanctions, hardened admin_audit_logs
-- Extensions: karma_ledger entry_type (hold / release / forfeit) + immutability
-- Helpers: get_policy_int, get_policy_json, admin_update_policy_config,
--          log_event, active_sanctions, can_borrow
-- Safe additive migration: preserves all existing Phase 1-8 features & data.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Shared Append-Only Guard Trigger (Blocks UPDATE & client/manual DELETE)
-- ----------------------------------------------------------------------------
create or replace function public.prevent_row_mutation()
returns trigger
language plpgsql
as $$
begin
  -- Allow cascading user cleanup ONLY from Supabase Auth admin deleteUser()
  if tg_op = 'DELETE' and session_user = 'supabase_auth_admin' then
    return old;
  end if;

  raise exception 'Rows in "%" are strictly append-only and cannot be modified or deleted.', tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Policy Configuration Table (Server Single Source of Truth — No Hardcoding)
-- ----------------------------------------------------------------------------
create table if not exists public.policy_config (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,63}$'),
  value_json jsonb not null,
  value_type text not null check (value_type in ('integer', 'boolean', 'json')),
  description text not null check (char_length(btrim(description)) >= 5),
  min_int integer,
  max_int integer,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.policy_config enable row level security;

drop policy if exists "Verified users read policy config" on public.policy_config;
create policy "Verified users read policy config"
  on public.policy_config for select
  to authenticated
  using (public.is_verified_campus_user() or public.is_admin());

-- Direct client INSERT / UPDATE / DELETE are disallowed; admins must use RPC.

-- Seed approved Accountability defaults idempotently (preserve admin edits if already present)
insert into public.policy_config (key, value_json, value_type, description, min_int, max_int)
values
  ('handover_confirm_window_hours', '24'::jsonb, 'integer', 'Hours borrower has to confirm or dispute a lender-attested pickup before auto-confirm', 1, 168),
  ('dispute_window_after_return_hours', '48'::jsonb, 'integer', 'Hours after confirmed return during which either party may open a dispute', 1, 336),
  ('dispute_response_window_hours', '48'::jsonb, 'integer', 'Hours respondent has to submit counter-evidence in an open dispute', 1, 336),
  ('max_active_borrows', '2'::jsonb, 'integer', 'Maximum concurrent active borrows allowed per student', 1, 20),
  ('new_user_loans_before_full_access', '2'::jsonb, 'integer', 'Completed returns required before a borrower unlocks Medium and High value tiers', 0, 20),
  ('reminder_schedule_hours', '{"before_due": [-24, 0], "after_due": [24, 72]}'::jsonb, 'json', 'Offsets in hours relative to due_at for automated loan reminders', null, null),
  ('overdue_flag_to_admin_days', '7'::jsonb, 'integer', 'Days overdue after which a loan is automatically flagged in the admin queue', 1, 60),
  ('max_extensions', '1'::jsonb, 'integer', 'Maximum approved due-date extensions permitted per loan', 0, 5),
  ('max_extension_hours', '48'::jsonb, 'integer', 'Maximum duration increase in hours per extension request', 1, 336),
  ('nudge_cooldown_hours', '24'::jsonb, 'integer', 'Minimum hours required between lender return nudges on the same loan', 1, 168),
  ('karma_late_return', '-5'::jsonb, 'integer', 'Karma adjustment applied once when a loan is returned after due_at', -100, 0),
  ('karma_no_show', '-5'::jsonb, 'integer', 'Karma adjustment applied to a verified meetup no-show party', -100, 0),
  ('karma_frivolous_dispute', '-10'::jsonb, 'integer', 'Karma adjustment applied when an admin marks a dispute frivolous or false', -100, 0),
  ('karma_dispute_lost', '-15'::jsonb, 'integer', 'Karma adjustment applied when an admin rules a dispute against a party', -100, 0),
  ('same_pair_karma_cap_count', '2'::jsonb, 'integer', 'Maximum positive lend/return Karma awards between the same two users in window', 1, 20),
  ('same_pair_karma_cap_days', '30'::jsonb, 'integer', 'Rolling window in days for the same-pair positive Karma cap', 1, 365),
  ('cancellation_notice_hours', '2'::jsonb, 'integer', 'Minimum hours notice before meetup required for penalty-free accepted loan cancellation', 0, 72),
  ('pickup_checkin_grace_minutes', '30'::jsonb, 'integer', 'Minutes after check-in required before reporting the absent peer as a no-show', 5, 240),
  ('closed_dispute_retention_days', '30'::jsonb, 'integer', 'Days after dispute closure before heavy evidence photos and chat transcripts purge', 7, 365),
  ('dispute_admin_sla_hours', '48'::jsonb, 'integer', 'Target hours for admin initial decision on a dispute', 1, 336),
  ('max_appeals_per_decision', '1'::jsonb, 'integer', 'Maximum appeals allowed per decided dispute', 0, 3),
  ('low_tier_max_value_inr', '500'::jsonb, 'integer', 'Maximum estimated item value (INR) included in the Low tier', 50, 10000),
  ('medium_tier_max_value_inr', '3000'::jsonb, 'integer', 'Maximum estimated item value (INR) included in the Medium tier', 100, 50000),
  ('stake_low_tier_karma', '5'::jsonb, 'integer', 'Non-monetary Karma stake held at pickup for Low-tier items', 0, 25),
  ('stake_medium_tier_karma', '15'::jsonb, 'integer', 'Non-monetary Karma stake held at pickup for Medium-tier items', 0, 100),
  ('stake_high_tier_karma', '30'::jsonb, 'integer', 'Non-monetary Karma stake held at pickup for High-tier items', 0, 200)
on conflict (key) do nothing;

-- Server policy lookup helpers
create or replace function public.get_policy_int(
  p_key text,
  p_fallback integer default 0
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select (value_json #>> '{}')::integer
      from public.policy_config
      where key = p_key and value_type = 'integer'
    ),
    p_fallback
  );
$$;

create or replace function public.get_policy_json(
  p_key text,
  p_fallback jsonb default '{}'::jsonb
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select value_json
      from public.policy_config
      where key = p_key
    ),
    p_fallback
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. Harden Admin Audit Log (`admin_audit_logs` from 0010 -> Append-Only)
-- ----------------------------------------------------------------------------
alter table public.admin_audit_logs
  alter column admin_id drop not null;

alter table public.admin_audit_logs
  drop constraint if exists admin_audit_logs_admin_id_fkey;

alter table public.admin_audit_logs
  add constraint admin_audit_logs_admin_id_fkey
  foreign key (admin_id) references public.profiles(id) on delete set null;

create index if not exists idx_admin_audit_logs_admin_created
  on public.admin_audit_logs(admin_id, created_at desc);

create index if not exists idx_admin_audit_logs_target
  on public.admin_audit_logs(target_type, target_id, created_at desc);

drop trigger if exists trg_admin_audit_logs_append_only on public.admin_audit_logs;
create trigger trg_admin_audit_logs_append_only
  before update or delete on public.admin_audit_logs
  for each row
  execute function public.prevent_row_mutation();

-- Audited Admin RPC to update policy_config safely with type & bound checks
create or replace function public.admin_update_policy_config(
  p_key text,
  p_value_json jsonb,
  p_reason text default ''
)
returns public.policy_config
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
  v_row public.policy_config;
  v_num numeric;
  v_int integer;
  v_low_max integer;
  v_med_max integer;
  v_clean_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_admin() then
    raise exception 'Only admins can update policy configuration.' using errcode = 'insufficient_privilege';
  end if;

  if p_value_json is null then
    raise exception 'Policy value cannot be null.' using errcode = 'check_violation';
  end if;

  select * into v_row
  from public.policy_config
  where key = p_key
  for update;

  if not found then
    raise exception 'Unknown policy_config key: %', p_key using errcode = 'no_data_found';
  end if;

  if v_row.value_type = 'integer' then
    if jsonb_typeof(p_value_json) <> 'number' then
      raise exception 'Policy key "%" requires an integer value.', p_key using errcode = 'check_violation';
    end if;
    v_num := (p_value_json #>> '{}')::numeric;
    if v_num <> trunc(v_num) then
      raise exception 'Policy key "%" must be a whole integer.', p_key using errcode = 'check_violation';
    end if;
    v_int := v_num::integer;
    if v_row.min_int is not null and v_int < v_row.min_int then
      raise exception 'Value % is below minimum (%) for "%".', v_int, v_row.min_int, p_key using errcode = 'check_violation';
    end if;
    if v_row.max_int is not null and v_int > v_row.max_int then
      raise exception 'Value % exceeds maximum (%) for "%".', v_int, v_row.max_int, p_key using errcode = 'check_violation';
    end if;

    -- Keep Low < Medium tier boundary invariant
    if p_key = 'low_tier_max_value_inr' then
      v_med_max := public.get_policy_int('medium_tier_max_value_inr', 3000);
      if v_int >= v_med_max then
        raise exception 'Low tier max (%) must be less than Medium tier max (%).', v_int, v_med_max
          using errcode = 'check_violation';
      end if;
    elsif p_key = 'medium_tier_max_value_inr' then
      v_low_max := public.get_policy_int('low_tier_max_value_inr', 500);
      if v_int <= v_low_max then
        raise exception 'Medium tier max (%) must exceed Low tier max (%).', v_int, v_low_max
          using errcode = 'check_violation';
      end if;
    end if;
  elsif v_row.value_type = 'boolean' then
    if jsonb_typeof(p_value_json) <> 'boolean' then
      raise exception 'Policy key "%" requires a boolean value.', p_key using errcode = 'check_violation';
    end if;
  else
    if jsonb_typeof(p_value_json) <> 'object' then
      raise exception 'Policy key "%" requires a JSON object.', p_key using errcode = 'check_violation';
    end if;
    if p_key = 'reminder_schedule_hours' then
      if jsonb_typeof(p_value_json -> 'before_due') <> 'array'
         or jsonb_typeof(p_value_json -> 'after_due') <> 'array' then
        raise exception 'reminder_schedule_hours must contain before_due and after_due arrays.'
          using errcode = 'check_violation';
      end if;
    end if;
  end if;

  update public.policy_config
  set value_json = p_value_json,
      updated_by = v_admin_id,
      updated_at = now()
  where key = p_key
  returning * into v_row;

  insert into public.admin_audit_logs (admin_id, action, target_type, details)
  values (
    v_admin_id,
    'update_policy_config',
    'policy_config',
    jsonb_build_object(
      'key', p_key,
      'new_value', p_value_json,
      'reason', case when v_clean_reason = '' then 'Updated via Admin Portal' else v_clean_reason end
    )
  );

  return v_row;
end;
$$;

grant execute on function public.admin_update_policy_config(text, jsonb, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Append-Only Loan Events Timeline + Server-Only log_event(...) Helper
-- ----------------------------------------------------------------------------
create table if not exists public.loan_events (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('lender', 'borrower', 'admin', 'system')),
  event_type text not null check (char_length(btrim(event_type)) between 2 and 64),
  from_status text,
  to_status text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_loan_events_loan_created
  on public.loan_events(loan_id, created_at asc);

create index if not exists idx_loan_events_actor_created
  on public.loan_events(actor_id, created_at desc)
  where actor_id is not null;

alter table public.loan_events enable row level security;

drop policy if exists "Loan participants or admins read loan events" on public.loan_events;
create policy "Loan participants or admins read loan events"
  on public.loan_events for select
  to authenticated
  using (
    public.is_verified_campus_user()
    and (
      public.is_admin()
      or exists (
        select 1
        from public.loans l
        where l.id = loan_id
          and (l.lender_id = auth.uid() or l.borrower_id = auth.uid())
      )
    )
  );

drop trigger if exists trg_loan_events_append_only on public.loan_events;
create trigger trg_loan_events_append_only
  before update or delete on public.loan_events
  for each row
  execute function public.prevent_row_mutation();

-- Server-only helper to append verified loan events (NEVER callable directly by clients)
create or replace function public.log_event(
  p_loan_id uuid,
  p_event_type text,
  p_from_status text default null,
  p_to_status text default null,
  p_actor_id uuid default null,
  p_actor_role text default 'system',
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_role text := coalesce(nullif(btrim(p_actor_role), ''), 'system');
begin
  if v_role not in ('lender', 'borrower', 'admin', 'system') then
    v_role := 'system';
  end if;

  insert into public.loan_events (
    loan_id,
    actor_id,
    actor_role,
    event_type,
    from_status,
    to_status,
    metadata
  )
  values (
    p_loan_id,
    p_actor_id,
    v_role,
    btrim(p_event_type),
    p_from_status,
    p_to_status,
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_event_id;

  return v_event_id;
end;
$$;

revoke all on function public.log_event(uuid, text, text, text, uuid, text, jsonb)
  from public, anon, authenticated;

-- Automatically record every loan creation & status change in loan_events
create or replace function public.handle_loan_lifecycle_event_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := 'system';
begin
  if v_uid is not null then
    if v_uid = new.lender_id then
      v_role := 'lender';
    elsif v_uid = new.borrower_id then
      v_role := 'borrower';
    elsif public.is_admin() then
      v_role := 'admin';
    end if;
  end if;

  if tg_op = 'INSERT' then
    perform public.log_event(
      new.id,
      'loan_created_' || new.status,
      null,
      new.status,
      coalesce(v_uid, new.borrower_id),
      v_role,
      jsonb_build_object(
        'listing_id', new.listing_id,
        'request_id', new.request_id,
        'due_at', new.due_at
      )
    );
  elsif tg_op = 'UPDATE' and old.status is distinct from new.status then
    perform public.log_event(
      new.id,
      'status_' || new.status,
      old.status,
      new.status,
      v_uid,
      v_role,
      jsonb_strip_nulls(jsonb_build_object(
        'due_at', new.due_at,
        'dispute_reason', case when new.status = 'disputed' then new.dispute_reason else null end
      ))
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_loans_log_lifecycle_events on public.loans;
create trigger trg_loans_log_lifecycle_events
  after insert or update of status on public.loans
  for each row
  execute function public.handle_loan_lifecycle_event_trigger();

-- Backfill initial anchor event for any pre-existing loans idempotently
insert into public.loan_events (loan_id, actor_id, actor_role, event_type, from_status, to_status, metadata, created_at)
select
  l.id,
  l.borrower_id,
  'system',
  'loan_created_' || l.status,
  null,
  l.status,
  jsonb_build_object('backfilled', true, 'due_at', l.due_at),
  l.created_at
from public.loans l
where not exists (
  select 1 from public.loan_events e where e.loan_id = l.id
);

-- ----------------------------------------------------------------------------
-- 5. Sanctions Table (Owner + Admin Visible Only) & active_sanctions()
-- ----------------------------------------------------------------------------
create table if not exists public.sanctions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  sanction_type text not null check (
    sanction_type in ('warning', 'karma_penalty', 'borrow_lock', 'temp_suspension', 'ban')
  ),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  source_type text not null check (source_type in ('system', 'admin')),
  issued_by uuid references public.profiles(id) on delete set null,
  loan_id uuid references public.loans(id) on delete set null,
  dispute_id uuid,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  lifted_at timestamptz,
  lifted_by uuid references public.profiles(id) on delete set null,
  lift_reason text,
  is_appealable boolean not null default true,
  created_at timestamptz not null default now(),
  constraint sanctions_window_check check (ends_at is null or ends_at > starts_at),
  constraint sanctions_source_actor_check check (
    (source_type = 'system' and issued_by is null)
    or (source_type = 'admin' and issued_by is not null)
  )
);

create index if not exists idx_sanctions_user_active
  on public.sanctions(user_id, starts_at desc)
  where lifted_at is null;

create index if not exists idx_sanctions_loan
  on public.sanctions(loan_id)
  where loan_id is not null;

alter table public.sanctions enable row level security;

drop policy if exists "Users read own sanctions or admin reads all" on public.sanctions;
create policy "Users read own sanctions or admin reads all"
  on public.sanctions for select
  to authenticated
  using (
    (user_id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  );

create or replace function public.guard_sanctions_writes()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if session_user = 'supabase_auth_admin' then
      return old;
    end if;
    raise exception 'Sanctions cannot be deleted; lift them with a documented reason instead.'
      using errcode = 'insufficient_privilege';
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.user_id is distinct from old.user_id
       or new.sanction_type is distinct from old.sanction_type
       or new.reason is distinct from old.reason
       or new.source_type is distinct from old.source_type
       or new.issued_by is distinct from old.issued_by
       or new.loan_id is distinct from old.loan_id
       or new.dispute_id is distinct from old.dispute_id
       or new.starts_at is distinct from old.starts_at
       or new.created_at is distinct from old.created_at then
      raise exception 'Historical sanction fields are immutable.'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_sanctions_writes on public.sanctions;
create trigger trg_guard_sanctions_writes
  before update or delete on public.sanctions
  for each row
  execute function public.guard_sanctions_writes();

create or replace function public.active_sanctions(
  p_user_id uuid default auth.uid()
)
returns setof public.sanctions
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_caller);
begin
  if v_caller is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if v_target <> v_caller and not public.is_admin() then
    raise exception 'You can only view your own active sanctions.' using errcode = 'insufficient_privilege';
  end if;

  return query
  select s.*
  from public.sanctions s
  where s.user_id = v_target
    and s.lifted_at is null
    and s.starts_at <= now()
    and (s.ends_at is null or s.ends_at > now())
  order by s.created_at desc;
end;
$$;

grant execute on function public.active_sanctions(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Extend karma_ledger (hold / release / forfeit) + Immutability Trigger
-- ----------------------------------------------------------------------------
alter table public.karma_ledger
  add column if not exists entry_type text not null default 'award_penalty',
  add column if not exists hold_group_id uuid;

alter table public.karma_ledger
  drop constraint if exists karma_ledger_entry_type_check;

alter table public.karma_ledger
  add constraint karma_ledger_entry_type_check
  check (entry_type in ('award_penalty', 'hold', 'release', 'forfeit'));

alter table public.karma_ledger
  drop constraint if exists karma_ledger_hold_fields_check;

alter table public.karma_ledger
  add constraint karma_ledger_hold_fields_check check (
    (entry_type = 'award_penalty')
    or (entry_type = 'hold' and delta < 0 and hold_group_id is not null)
    or (entry_type = 'release' and delta > 0 and hold_group_id is not null)
    or (entry_type = 'forfeit' and delta >= 0 and hold_group_id is not null)
  );

create unique index if not exists uq_karma_hold_group_action
  on public.karma_ledger(user_id, hold_group_id, entry_type)
  where hold_group_id is not null
    and entry_type in ('hold', 'release', 'forfeit');

drop trigger if exists trg_karma_ledger_append_only on public.karma_ledger;
create trigger trg_karma_ledger_append_only
  before update or delete on public.karma_ledger
  for each row
  execute function public.prevent_row_mutation();

-- Internal helper to calculate available vs held Karma accurately for one user
create or replace function public.compute_user_karma_breakdown(p_user_id uuid)
returns table (
  available_karma integer,
  held_karma integer,
  total_karma integer
)
language sql
stable
security definer
set search_path = public
as $$
  with agg as (
    select
      coalesce(sum(k.delta), 0)::integer as avail,
      coalesce((
        select sum(-h.delta)::integer
        from public.karma_ledger h
        where h.user_id = p_user_id
          and h.entry_type = 'hold'
          and not exists (
            select 1
            from public.karma_ledger s
            where s.user_id = h.user_id
              and s.hold_group_id = h.hold_group_id
              and s.entry_type in ('release', 'forfeit')
          )
      ), 0)::integer as held
    from public.karma_ledger k
    where k.user_id = p_user_id
  )
  select avail, held, (avail + held)::integer
  from agg;
$$;

revoke all on function public.compute_user_karma_breakdown(uuid)
  from public, anon, authenticated;

-- Update public_profiles so open temporary holds never leak held amounts or alter public reputation
create or replace view public.public_profiles as
select
  p.id,
  p.display_name,
  p.year_label,
  p.department_id,
  p.zone_id,
  p.onboarding_completed,
  p.created_at,
  coalesce((
    select b.total_karma
    from public.compute_user_karma_breakdown(p.id) b
  ), 0) as karma_balance,
  p.avatar_path
from public.profiles p
where p.onboarding_completed = true
  and p.deleted_at is null
  and p.is_suspended = false
  and public.is_verified_campus_user();

revoke all on public.public_profiles from public, anon;
grant select on public.public_profiles to authenticated;

-- Keep get_my_karma_balance returning available_karma for seamless compatibility
create or replace function public.get_my_karma_balance()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select available_karma from public.compute_user_karma_breakdown(auth.uid())), 0);
$$;

grant execute on function public.get_my_karma_balance() to authenticated;

-- Extend get_my_trust_summary compatibly with available_karma, held_karma, total_karma, active_sanctions_count
create or replace function public.get_my_trust_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_available_karma integer := 0;
  v_held_karma integer := 0;
  v_total_karma integer := 0;
  v_karma_30d integer := 0;
  v_loans_given integer := 0;
  v_loans_taken integer := 0;
  v_active_listings integer := 0;
  v_streak integer := 0;
  v_badges text[] := '{}';
  v_is_top_10 boolean := false;
  v_active_sanctions integer := 0;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  select available_karma, held_karma, total_karma
  into v_available_karma, v_held_karma, v_total_karma
  from public.compute_user_karma_breakdown(v_uid);

  -- 30-day score ignores open/released temporary holds; counts finalized awards/penalties and finalized forfeits
  select (
    coalesce((
      select sum(k.delta)::integer
      from public.karma_ledger k
      where k.user_id = v_uid
        and k.entry_type in ('award_penalty', 'forfeit')
        and k.created_at >= now() - interval '30 days'
    ), 0)
    - coalesce((
      select sum(-h.delta)::integer
      from public.karma_ledger f
      join public.karma_ledger h
        on h.user_id = f.user_id
       and h.hold_group_id = f.hold_group_id
       and h.entry_type = 'hold'
      where f.user_id = v_uid
        and f.entry_type = 'forfeit'
        and f.delta = 0
        and f.created_at >= now() - interval '30 days'
    ), 0)
  )::integer
  into v_karma_30d;

  select count(*)::integer
  into v_loans_given
  from public.loans
  where lender_id = v_uid and status = 'returned';

  select count(*)::integer
  into v_loans_taken
  from public.loans
  where borrower_id = v_uid and status in ('handed_over', 'overdue', 'returned');

  select count(*)::integer
  into v_active_listings
  from public.listings
  where owner_id = v_uid and deleted_at is null;

  v_streak := public.compute_on_time_streak(v_uid);

  select coalesce(array_agg(badge_code order by awarded_at), '{}')
  into v_badges
  from public.user_badges
  where user_id = v_uid;

  select count(*)::integer
  into v_active_sanctions
  from public.sanctions s
  where s.user_id = v_uid
    and s.lifted_at is null
    and s.starts_at <= now()
    and (s.ends_at is null or s.ends_at > now());

  with ranked as (
    select
      p.id,
      (
        coalesce((
          select sum(k.delta)
          from public.karma_ledger k
          where k.user_id = p.id
            and k.entry_type in ('award_penalty', 'forfeit')
            and k.created_at >= now() - interval '30 days'
        ), 0)
        - coalesce((
          select sum(-h.delta)
          from public.karma_ledger f
          join public.karma_ledger h
            on h.user_id = f.user_id
           and h.hold_group_id = f.hold_group_id
           and h.entry_type = 'hold'
          where f.user_id = p.id
            and f.entry_type = 'forfeit'
            and f.delta = 0
            and f.created_at >= now() - interval '30 days'
        ), 0)
      ) as score_30d,
      percent_rank() over (
        order by (
          coalesce((
            select sum(k.delta)
            from public.karma_ledger k
            where k.user_id = p.id
              and k.entry_type in ('award_penalty', 'forfeit')
              and k.created_at >= now() - interval '30 days'
          ), 0)
          - coalesce((
            select sum(-h.delta)
            from public.karma_ledger f
            join public.karma_ledger h
              on h.user_id = f.user_id
             and h.hold_group_id = f.hold_group_id
             and h.entry_type = 'hold'
            where f.user_id = p.id
              and f.entry_type = 'forfeit'
              and f.delta = 0
              and f.created_at >= now() - interval '30 days'
          ), 0)
        ) desc
      ) as pct_rank
    from public.profiles p
    where p.onboarding_completed = true and p.deleted_at is null and p.is_suspended = false
  )
  select (score_30d > 0 and pct_rank <= 0.10)
  into v_is_top_10
  from ranked
  where id = v_uid;

  if coalesce(v_is_top_10, false) and not ('top_contributor' = any(v_badges)) then
    v_badges := array_append(v_badges, 'top_contributor');
  end if;

  return jsonb_build_object(
    'karma_balance', v_available_karma,
    'available_karma', v_available_karma,
    'held_karma', v_held_karma,
    'total_karma', v_total_karma,
    'karma_30d', v_karma_30d,
    'loans_given', v_loans_given,
    'loans_taken', v_loans_taken,
    'lend_borrow_balance', v_loans_given - v_loans_taken,
    'active_listings_count', v_active_listings,
    'on_time_streak', v_streak,
    'active_sanctions_count', v_active_sanctions,
    'badges', to_jsonb(v_badges)
  );
end;
$$;

-- Keep get_campus_leaderboard using total earned-minus-forfeited Karma so active holds never distort rankings
create or replace function public.get_campus_leaderboard(p_limit integer default 50)
returns table (
  user_id uuid,
  display_name text,
  year_label text,
  zone_id uuid,
  department_id uuid,
  karma_balance integer,
  karma_30d integer,
  loans_given integer,
  loans_taken integer,
  on_time_streak integer,
  badges text[],
  is_top_contributor boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  return query
  with stats as (
    select
      p.id as uid,
      p.display_name,
      p.year_label,
      p.zone_id,
      p.department_id,
      coalesce((select b.total_karma from public.compute_user_karma_breakdown(p.id) b), 0) as k_total,
      (
        coalesce((
          select sum(k.delta)::integer
          from public.karma_ledger k
          where k.user_id = p.id
            and k.entry_type in ('award_penalty', 'forfeit')
            and k.created_at >= now() - interval '30 days'
        ), 0)
        - coalesce((
          select sum(-h.delta)::integer
          from public.karma_ledger f
          join public.karma_ledger h
            on h.user_id = f.user_id
           and h.hold_group_id = f.hold_group_id
           and h.entry_type = 'hold'
          where f.user_id = p.id
            and f.entry_type = 'forfeit'
            and f.delta = 0
            and f.created_at >= now() - interval '30 days'
        ), 0)
      )::integer as k_30d,
      (select count(*)::integer from public.loans l where l.lender_id = p.id and l.status = 'returned') as given_cnt,
      (select count(*)::integer from public.loans l where l.borrower_id = p.id and l.status in ('handed_over', 'overdue', 'returned')) as taken_cnt,
      public.compute_on_time_streak(p.id) as streak_cnt,
      coalesce((select array_agg(b.badge_code order by b.awarded_at) from public.user_badges b where b.user_id = p.id), '{}'::text[]) as stored_badges
    from public.profiles p
    where p.onboarding_completed = true
      and p.deleted_at is null
      and p.is_suspended = false
  ),
  ranked as (
    select
      s.*,
      (s.k_30d > 0 and percent_rank() over (order by s.k_30d desc) <= 0.10) as top_10
    from stats s
  )
  select
    r.uid,
    r.display_name,
    r.year_label,
    r.zone_id,
    r.department_id,
    r.k_total,
    r.k_30d,
    r.given_cnt,
    r.taken_cnt,
    r.streak_cnt,
    case
      when r.top_10 and not ('top_contributor' = any(r.stored_badges))
        then array_append(r.stored_badges, 'top_contributor')
      else r.stored_badges
    end as badges,
    r.top_10
  from ranked r
  order by r.k_total desc, r.given_cnt desc, r.uid
  limit least(greatest(p_limit, 1), 100);
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Eligibility Helper: can_borrow(user)
-- ----------------------------------------------------------------------------
create or replace function public.can_borrow(
  p_user_id uuid default auth.uid()
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_caller);
  v_profile public.profiles;
  v_blocking_sanction jsonb;
  v_overdue_count integer := 0;
  v_active_borrows integer := 0;
  v_completed_returns integer := 0;
  v_max_active_borrows integer := public.get_policy_int('max_active_borrows', 2);
  v_new_user_threshold integer := public.get_policy_int('new_user_loans_before_full_access', 2);
  v_low_tier_max integer := public.get_policy_int('low_tier_max_value_inr', 500);
  v_avail_karma integer := 0;
  v_held_karma integer := 0;
  v_reasons text[] := '{}';
  v_allowed boolean := true;
begin
  if v_caller is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if v_target <> v_caller and not public.is_admin() then
    raise exception 'You can only check your own borrow eligibility.' using errcode = 'insufficient_privilege';
  end if;

  select * into v_profile
  from public.profiles
  where id = v_target;

  if not found
     or not public.is_allowed_campus_email(v_profile.email)
     or v_profile.deleted_at is not null
     or v_profile.is_suspended
     or not v_profile.onboarding_completed then
    v_allowed := false;
    v_reasons := array_append(v_reasons, 'Complete verified campus onboarding with an active account first.');
  end if;

  select to_jsonb(s) into v_blocking_sanction
  from public.sanctions s
  where s.user_id = v_target
    and s.lifted_at is null
    and s.starts_at <= now()
    and (s.ends_at is null or s.ends_at > now())
    and s.sanction_type in ('borrow_lock', 'temp_suspension', 'ban')
  order by s.created_at desc
  limit 1;

  if v_blocking_sanction is not null then
    v_allowed := false;
    v_reasons := array_append(
      v_reasons,
      coalesce(v_blocking_sanction ->> 'reason', 'Active borrowing restriction on your account.')
    );
  end if;

  select count(*)::integer into v_overdue_count
  from public.loans
  where borrower_id = v_target
    and status = 'overdue';

  if v_overdue_count > 0 then
    v_allowed := false;
    v_reasons := array_append(
      v_reasons,
      'You have an overdue loan. Return the overdue item first to unlock borrowing.'
    );
  end if;

  select count(*)::integer into v_active_borrows
  from public.loans
  where borrower_id = v_target
    and status in ('accepted', 'handed_over', 'overdue', 'disputed');

  if v_active_borrows >= v_max_active_borrows then
    v_allowed := false;
    v_reasons := array_append(
      v_reasons,
      format('Active borrow limit reached (%s/%s active loans).', v_active_borrows, v_max_active_borrows)
    );
  end if;

  select count(*)::integer into v_completed_returns
  from public.loans
  where borrower_id = v_target
    and status = 'returned';

  select available_karma, held_karma
  into v_avail_karma, v_held_karma
  from public.compute_user_karma_breakdown(v_target);

  return jsonb_build_object(
    'allowed', v_allowed,
    'reasons', to_jsonb(v_reasons),
    'blocking_sanction', v_blocking_sanction,
    'overdue_count', v_overdue_count,
    'active_borrows', v_active_borrows,
    'max_active_borrows', v_max_active_borrows,
    'completed_returns', v_completed_returns,
    'new_user_loans_required', v_new_user_threshold,
    'is_full_access', (v_completed_returns >= v_new_user_threshold),
    'max_allowed_value_inr', case when v_completed_returns >= v_new_user_threshold then null else v_low_tier_max end,
    'available_karma', coalesce(v_avail_karma, 0),
    'held_karma', coalesce(v_held_karma, 0)
  );
end;
$$;

grant execute on function public.can_borrow(uuid) to authenticated;
