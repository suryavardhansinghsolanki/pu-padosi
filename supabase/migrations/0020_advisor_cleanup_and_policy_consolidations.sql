-- ============================================================================
-- PU Padosi - Migration 0020: Security & Performance Advisor Cleanup
-- ============================================================================
-- Resolves all remaining actionable Supabase Advisor items cleanly without
-- altering user-facing behavior or breaking RLS:
--   1. Performance (`0006_multiple_permissive_policies`): splits `FOR ALL` admin
--      policies on `zones`, `departments`, and `meetup_points` into
--      `INSERT` / `UPDATE` / `DELETE` so `authenticated` `SELECT` has only ONE
--      permissive policy per table.
--   2. Security (`0028_anon_security_definer_function_executable` + `0029`):
--      revokes `EXECUTE` from `PUBLIC`, `anon`, and `authenticated` on all
--      trigger / event_trigger functions in `public` (`enforce_campus_email_*`,
--      `guard_*`, `handle_*`, `rls_auto_enable`) — PostgreSQL fires triggers via
--      the table owner/hook and never requires `PUBLIC`/`anon`/`authenticated`
--      `EXECUTE` privileges.
--   3. Revokes `EXECUTE` from `PUBLIC`, `anon`, and `authenticated` on internal
--      server-only policy helpers (`get_policy_int`, `get_policy_json`,
--      `compute_required_stake_karma`) that are only called inside
--      `SECURITY DEFINER` RPCs.
--   4. Idempotently enforces privilege-level write lock (`REVOKE INSERT,
--      UPDATE, DELETE`) on server-owned / append-only tables.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Consolidate Config Table RLS Policies (Eliminate Multiple SELECT Policies)
-- ----------------------------------------------------------------------------

-- public.zones
drop policy if exists "Admins manage zones" on public.zones;
drop policy if exists "Verified users read active zones" on public.zones;
create policy "Verified users read active zones"
  on public.zones for select
  to authenticated
  using (
    (is_active = true and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

drop policy if exists "Admins insert zones" on public.zones;
create policy "Admins insert zones"
  on public.zones for insert
  to authenticated
  with check ((select public.is_admin()));

drop policy if exists "Admins update zones" on public.zones;
create policy "Admins update zones"
  on public.zones for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Admins delete zones" on public.zones;
create policy "Admins delete zones"
  on public.zones for delete
  to authenticated
  using ((select public.is_admin()));

-- public.departments
drop policy if exists "Admins manage departments" on public.departments;
drop policy if exists "Verified users read active departments" on public.departments;
create policy "Verified users read active departments"
  on public.departments for select
  to authenticated
  using (
    (is_active = true and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

drop policy if exists "Admins insert departments" on public.departments;
create policy "Admins insert departments"
  on public.departments for insert
  to authenticated
  with check ((select public.is_admin()));

drop policy if exists "Admins update departments" on public.departments;
create policy "Admins update departments"
  on public.departments for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Admins delete departments" on public.departments;
create policy "Admins delete departments"
  on public.departments for delete
  to authenticated
  using ((select public.is_admin()));

-- public.meetup_points
drop policy if exists "Admins manage meetup points" on public.meetup_points;
drop policy if exists "Verified users read active meetup points" on public.meetup_points;
create policy "Verified users read active meetup points"
  on public.meetup_points for select
  to authenticated
  using (
    (is_active = true and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

drop policy if exists "Admins insert meetup points" on public.meetup_points;
create policy "Admins insert meetup points"
  on public.meetup_points for insert
  to authenticated
  with check ((select public.is_admin()));

drop policy if exists "Admins update meetup points" on public.meetup_points;
create policy "Admins update meetup points"
  on public.meetup_points for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Admins delete meetup points" on public.meetup_points;
create policy "Admins delete meetup points"
  on public.meetup_points for delete
  to authenticated
  using ((select public.is_admin()));

-- ----------------------------------------------------------------------------
-- 2. Revoke EXECUTE on All Trigger / Event-Trigger Functions & Internal Helpers
-- ----------------------------------------------------------------------------
do $$
declare
  v_proc record;
begin
  -- Trigger and event_trigger functions are never invoked directly over REST/RPC
  for v_proc in
    select p.oid::regprocedure as proc_sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype)
  loop
    execute format('revoke all on function %s from public, anon, authenticated', v_proc.proc_sig);
  end loop;
end
$$;

-- Internal server-only policy helpers (invoked only inside SECURITY DEFINER RPCs)
do $$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'public.get_policy_int(text, integer)',
    'public.get_policy_json(text, jsonb)',
    'public.compute_required_stake_karma(integer)'
  ]
  loop
    if to_regprocedure(v_sig) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', v_sig);
    end if;
  end loop;
end
$$;

-- ----------------------------------------------------------------------------
-- 3. Ensure Privilege-Level Write Lock on Server-Owned / Append-Only Tables
-- ----------------------------------------------------------------------------
do $$
declare
  v_tbl text;
begin
  foreach v_tbl in array array[
    'public.policy_config',
    'public.loan_events',
    'public.sanctions',
    'public.karma_ledger',
    'public.admin_audit_logs'
  ]
  loop
    if to_regclass(v_tbl) is not null then
      execute format('revoke insert, update, delete on table %s from public, anon, authenticated', v_tbl);
    end if;
  end loop;
end
$$;
