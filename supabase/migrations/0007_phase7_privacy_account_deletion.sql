-- ============================================================================
-- PU Padosi - Phase 7: Self-Service Account Deletion (DPDP-Aware)
-- ============================================================================
-- Removes personal data while preserving anonymised loan integrity records.

create or replace function public.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_has_active_loans boolean := false;
  v_anon_email text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if exists (
    select 1 from public.profiles
    where id = v_uid and role = 'admin' and deleted_at is null
  ) then
    raise exception 'Admin accounts must transfer admin privileges before deletion.' using errcode = 'check_violation';
  end if;

  -- Prevent deleting while holding or lending active unreturned items
  select exists (
    select 1 from public.loans
    where (borrower_id = v_uid or lender_id = v_uid)
      and status in ('accepted', 'handed_over', 'overdue', 'disputed')
  ) into v_has_active_loans;

  if v_has_active_loans then
    raise exception 'Complete or cancel all active loans before deleting your account.'
      using errcode = 'check_violation';
  end if;

  v_anon_email := 'deleted-' || replace(v_uid::text, '-', '') || '@poornima.edu.in';

  -- Cancel pending unaccepted requests/offers and withdraw listings
  update public.listings
  set deleted_at = coalesce(deleted_at, now()),
      is_available = false,
      updated_at = now()
  where owner_id = v_uid;

  update public.borrow_requests
  set status = 'cancelled',
      updated_at = now()
  where borrower_id = v_uid and status = 'open';

  update public.request_offers
  set status = 'withdrawn',
      updated_at = now()
  where lender_id = v_uid and status = 'pending';

  update public.loans
  set status = 'cancelled',
      updated_at = now()
  where (borrower_id = v_uid or lender_id = v_uid)
    and status = 'requested';

  delete from public.wishlists where user_id = v_uid;
  delete from public.notifications where user_id = v_uid;
  delete from public.blocks where blocker_id = v_uid or blocked_id = v_uid;

  -- Anonymise profile while retaining row FK integrity for historical loans
  perform set_config('app.onboarding_rpc', 'on', true);

  update public.profiles
  set email = v_anon_email,
      display_name = 'Deleted User',
      year_label = null,
      admission_year = null,
      zone_id = null,
      department_id = null,
      room_number = null,
      is_adult_confirmed = false,
      onboarding_completed = false,
      is_suspended = true,
      deleted_at = now(),
      updated_at = now()
  where id = v_uid;

  -- Scrub personal metadata & revoke active auth sessions in auth schema
  update auth.users
  set email = v_anon_email,
      phone = null,
      raw_user_meta_data = '{}'::jsonb,
      raw_app_meta_data = '{}'::jsonb,
      banned_until = '2999-12-31T23:59:59Z'::timestamptz,
      updated_at = now()
  where id = v_uid;

  delete from auth.sessions where user_id = v_uid;
  delete from auth.refresh_tokens where user_id = v_uid::text;

  return jsonb_build_object('deleted', true);
end;
$$;

grant execute on function public.delete_my_account() to authenticated;
