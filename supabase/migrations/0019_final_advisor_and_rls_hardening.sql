-- ============================================================================
-- PU Padosi - Migration 0019: Final Advisor, Anon-Revoke & Sequence Hardening
-- ============================================================================
-- Safe additive migration designed to run seamlessly at the end of 0001..0018
-- (or cleanly on an existing DB). Resolves every post-0014 Advisor item:
--   1. Locks `search_path = public` on 0018 functions + any remaining `public`
--      functions missing an explicit search_path (without overwriting custom
--      multi-schema paths like `public, private, extensions` or `public, auth`)
--   2. Revokes default PUBLIC & anon privileges across `public` non-trigger
--      functions & views while preserving `authenticated` RLS/RPC access
--   3. Guarantees `security_invoker = true` on `public_profiles` and
--      `public_trust_stats`
--   4. Adds missing composite/partial indexes for Phase 4-6 dispute & trust queries
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Lock Immutable `search_path = public` on Any Function Missing One
-- ----------------------------------------------------------------------------
do $$
declare
  v_proc record;
begin
  for v_proc in
    select p.oid::regprocedure as proc_sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and (
        p.proconfig is null
        or not exists (
          select 1
          from unnest(p.proconfig) cfg
          where cfg like 'search_path=%'
        )
      )
  loop
    execute format('alter function %s set search_path = public', v_proc.proc_sig);
  end loop;
end
$$;

-- ----------------------------------------------------------------------------
-- 2. Revoke Default PUBLIC / anon Privileges Across Views & Public Functions
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.public_profiles') is not null then
    execute 'alter view public.public_profiles set (security_invoker = true)';
    execute 'revoke all on public.public_profiles from public, anon';
    execute 'grant select on public.public_profiles to authenticated';
  end if;

  if to_regclass('public.public_trust_stats') is not null then
    execute 'alter view public.public_trust_stats set (security_invoker = true)';
    execute 'revoke all on public.public_trust_stats from public, anon';
    execute 'grant select on public.public_trust_stats to authenticated';
  end if;
end
$$;

do $$
declare
  v_proc record;
begin
  -- Revoke default PUBLIC/anon EXECUTE across all non-trigger public functions,
  -- explicitly preserving EXECUTE for `authenticated` ONLY where it already existed
  -- (so RLS/CHECK helpers and user RPCs work while internal helpers stay locked).
  for v_proc in
    select
      p.oid::regprocedure as proc_sig,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_had_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.prorettype <> 'trigger'::regtype
  loop
    if v_proc.auth_had_exec then
      execute format('revoke all on function %s from public, anon', v_proc.proc_sig);
      execute format('grant execute on function %s to authenticated', v_proc.proc_sig);
    else
      execute format('revoke all on function %s from public, anon, authenticated', v_proc.proc_sig);
    end if;
  end loop;
end
$$;

-- ----------------------------------------------------------------------------
-- 3. Performance Indexes for Phase 4-6 Dispute Rate-Limits & Trust Stats
-- ----------------------------------------------------------------------------
create index if not exists idx_loans_returned_participants
  on public.loans(status, returned_at)
  where status = 'returned';

do $$
begin
  if to_regclass('public.loan_disputes') is not null then
    execute 'create index if not exists idx_loan_disputes_opened_created on public.loan_disputes(opened_by, created_at desc)';
    execute 'create index if not exists idx_loan_disputes_appealed_at on public.loan_disputes(appealed_by, appealed_at desc) where appealed_by is not null';
  end if;

  if to_regclass('public.sanctions') is not null then
    execute 'create index if not exists idx_sanctions_dispute_active on public.sanctions(dispute_id, lifted_at) where dispute_id is not null';
  end if;
end
$$;

-- ----------------------------------------------------------------------------
-- 4. Privilege-Level Write Lock on Append-Only / Server-Owned Tables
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
