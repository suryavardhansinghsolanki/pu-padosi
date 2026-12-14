-- ============================================================================
-- PU Padosi - SQL RLS Verification Reference (Run inside Transaction & Rollback)
-- ============================================================================
-- Run in Supabase SQL Editor to verify DB-layer constraints without leaving data.

begin;

-- 1. Verify non-@poornima.edu.in fails domain function
do $$
begin
  if public.is_allowed_campus_email('outsider@gmail.com') then
    raise exception 'FAIL: outsider@gmail.com was accepted';
  end if;
  if public.is_allowed_campus_email('sub@dept.poornima.edu.in') then
    raise exception 'FAIL: subdomain email was accepted';
  end if;
  if not public.is_allowed_campus_email('  Student123@POORNIMA.EDU.IN ') then
    raise exception 'FAIL: valid uppercase/padded campus email was rejected';
  end if;
end $$;

-- 2. Verify prohibited item detector catches forbidden categories
do $$
begin
  if not public.contains_prohibited_item_terms('Need 500 cash urgently', 'return tomorrow') then
    raise exception 'FAIL: cash not blocked';
  end if;
  if not public.contains_prohibited_item_terms('Paracetamol tablet strip', 'headache') then
    raise exception 'FAIL: medicine not blocked';
  end if;
  if public.contains_prohibited_item_terms('Casio fx-991ES Scientific Calculator', 'Good condition') then
    raise exception 'FAIL: legitimate calculator falsely blocked';
  end if;
end $$;

-- 3. Verify contact masking removes emails and phone numbers
do $$
declare
  v_masked text;
begin
  v_masked := public.mask_sensitive_contact_text('Call +91 12345 67890 or mail test@gmail.com');
  if v_masked like '%98765%' or v_masked like '%test@gmail.com%' then
    raise exception 'FAIL: contact info not masked: %', v_masked;
  end if;
end $$;

-- 4. Verify Accountability Phase 1 policy_config seeds & append-only guards
do $$
declare
  v_cnt integer;
begin
  select count(*)::integer into v_cnt from public.policy_config;
  if v_cnt < 26 then
    raise exception 'FAIL: expected at least 26 policy_config keys, found %', v_cnt;
  end if;

  if public.get_policy_int('max_active_borrows', -1) <> 2 then
    raise exception 'FAIL: max_active_borrows default mismatch';
  end if;
  if public.get_policy_int('handover_confirm_window_hours', -1) <> 24 then
    raise exception 'FAIL: handover_confirm_window_hours default mismatch';
  end if;
  if public.get_policy_int('dispute_window_after_return_hours', -1) <> 48 then
    raise exception 'FAIL: dispute_window_after_return_hours default mismatch';
  end if;
end $$;

-- 5. Verify append-only trigger actively blocks DELETE / UPDATE on audit_logs & verify trigger existence on ledger/events
do $$
declare
  v_audit_id uuid;
begin
  insert into public.admin_audit_logs (admin_id, action, target_type, details)
  values (null, 'rls_test_probe', 'test', '{}'::jsonb)
  returning id into v_audit_id;

  begin
    update public.admin_audit_logs set action = 'tampered' where id = v_audit_id;
    raise exception 'FAIL: admin_audit_logs UPDATE was not blocked';
  exception when insufficient_privilege then
    null;
  end;

  begin
    delete from public.admin_audit_logs where id = v_audit_id;
    raise exception 'FAIL: admin_audit_logs DELETE was not blocked';
  exception when insufficient_privilege then
    null;
  end;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_karma_ledger_append_only' and not tgisinternal
  ) then
    raise exception 'FAIL: trg_karma_ledger_append_only missing';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_loan_events_append_only' and not tgisinternal
  ) then
    raise exception 'FAIL: trg_loan_events_append_only missing';
  end if;
end $$;

-- 6. Verify Phase 2 accessory checklist & fallback handover schema/functions
do $$
begin
  if not public.checklist_covers_snapshot('["Charger","Case"]'::jsonb, '["case","charger"]'::jsonb) then
    raise exception 'FAIL: checklist_covers_snapshot rejected valid accessories';
  end if;

  if public.checklist_covers_snapshot('["Charger","Case"]'::jsonb, '["charger"]'::jsonb) then
    raise exception 'FAIL: checklist_covers_snapshot allowed missing accessory';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'lender_attest_pickup' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: lender_attest_pickup function missing';
  end if;
end $$;

-- 7. Verify Phase 3 return/overdue schema, uniqueness constraints & RPC enforcement
do $$
begin
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'uq_pending_loan_extension_per_loan'
  ) then
    raise exception 'FAIL: uq_pending_loan_extension_per_loan missing';
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'uq_active_system_borrow_lock_per_loan'
  ) then
    raise exception 'FAIL: uq_active_system_borrow_lock_per_loan missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'run_overdue_and_reminder_sweep' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: run_overdue_and_reminder_sweep function missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'send_loan_nudge' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: send_loan_nudge function missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'request_loan_extension' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: request_loan_extension function missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'respond_loan_extension' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: respond_loan_extension function missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'assert_borrow_eligible' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: assert_borrow_eligible function missing';
  end if;
end $$;

-- 8. Verify Phase 4 disputes schema, different-admin appeal check, retention & audited chat RPC
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'loan_disputes_appeal_different_admin'
  ) then
    raise exception 'FAIL: loan_disputes_appeal_different_admin constraint missing';
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'uq_active_dispute_per_loan'
  ) then
    raise exception 'FAIL: uq_active_dispute_per_loan missing';
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'sanctions_dispute_id_fkey'
  ) then
    raise exception 'FAIL: sanctions_dispute_id_fkey missing';
  end if;

  if not exists (
    select 1 from storage.buckets where id = 'dispute-evidence' and public = false
  ) then
    raise exception 'FAIL: private dispute-evidence bucket missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'open_loan_dispute' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'respond_to_loan_dispute' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'admin_decide_dispute' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'appeal_dispute_decision' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'admin_decide_appeal' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'admin_get_dispute_chat' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'purge_expired_dispute_evidence' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: required Phase 4 dispute RPC missing';
  end if;
end $$;

-- 9. Accountability Phase 5 checks: loan stake columns, index, and stake RPCs
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'loans' and column_name = 'stake_karma'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'loans' and column_name = 'stake_status'
  ) then
    raise exception 'FAIL: Phase 5 loans stake columns missing';
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'idx_loans_stake_held_returned'
  ) then
    raise exception 'FAIL: idx_loans_stake_held_returned missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'compute_required_stake_karma' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'hold_loan_stake' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'release_loan_stake' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'forfeit_loan_stake' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'reverse_forfeited_loan_stake_on_appeal' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'release_eligible_loan_stakes' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: required Phase 5 stake RPC missing';
  end if;
end $$;

-- 10. Accountability Phase 6 checks: min_borrower_tier, self-lend block, public_trust_stats
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'listings' and column_name = 'min_borrower_tier'
  ) then
    raise exception 'FAIL: listings.min_borrower_tier missing';
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'loans_distinct_parties'
  ) then
    raise exception 'FAIL: loans_distinct_parties constraint missing';
  end if;

  if not exists (
    select 1 from pg_views where schemaname = 'public' and viewname = 'public_trust_stats'
  ) then
    raise exception 'FAIL: public_trust_stats view missing';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'compute_user_trust_tier' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'trust_tier_rank' and pronamespace = 'public'::regnamespace
  ) or not exists (
    select 1 from pg_proc where proname = 'get_public_trust_stats' and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'FAIL: required Phase 6 trust RPC missing';
  end if;
end $$;

-- 11. Migration 0019 checks: search_path locked & anon execute/view access revoked
do $$
declare
  v_missing integer := 0;
begin
  select count(*)::integer into v_missing
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prokind = 'f'
    and (
      p.proconfig is null
      or not exists (
        select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'
      )
    );

  if v_missing > 0 then
    raise exception 'FAIL: % public function(s) still lack explicit search_path', v_missing;
  end if;

  if has_table_privilege('anon', 'public.public_profiles', 'SELECT') then
    raise exception 'FAIL: anon must NOT have SELECT privilege on public_profiles';
  end if;

  if has_table_privilege('anon', 'public.public_trust_stats', 'SELECT') then
    raise exception 'FAIL: anon must NOT have SELECT privilege on public_trust_stats';
  end if;
end $$;

rollback;
