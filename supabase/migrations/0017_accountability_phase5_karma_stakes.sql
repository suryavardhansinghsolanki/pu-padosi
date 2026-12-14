-- ============================================================================
-- PU Padosi - Accountability Layer Phase 5: Karma Stake (Hold / Release / Forfeit)
-- - Reads tier thresholds & stake amounts from policy_config
-- - Verifies available_karma >= stake at request, accept, AND pickup
-- - Holds stake in karma_ledger (entry_type = 'hold') on QR & attested pickup
-- - Auto-releases stake after clean returned_at + 48h window in sweep RPC
-- - Forfeits stake to lender ONLY on admin-confirmed damage/loss dispute ruling
--   (with clean appeal reversal if overturned by a different admin)
-- Safe additive migration: preserves all existing Phase 1-8 & 1-4 features.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Loan Stake Snapshot Columns
-- ----------------------------------------------------------------------------
alter table public.loans
  add column if not exists stake_karma integer not null default 0 check (stake_karma >= 0),
  add column if not exists stake_status text not null default 'none'
    check (stake_status in ('none', 'held', 'released', 'forfeited')),
  add column if not exists stake_settled_at timestamptz;

create index if not exists idx_loans_stake_held_returned
  on public.loans(returned_at)
  where status = 'returned' and stake_status = 'held';

-- ----------------------------------------------------------------------------
-- 2. Policy-Driven Stake Tier Helper
-- ----------------------------------------------------------------------------
create or replace function public.compute_required_stake_karma(
  p_estimated_value_inr integer default null
)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_low_max integer := public.get_policy_int('low_tier_max_value_inr', 500);
  v_med_max integer := public.get_policy_int('medium_tier_max_value_inr', 3000);
  v_stake_low integer := public.get_policy_int('stake_low_tier_karma', 5);
  v_stake_med integer := public.get_policy_int('stake_medium_tier_karma', 15);
  v_stake_high integer := public.get_policy_int('stake_high_tier_karma', 30);
begin
  if p_estimated_value_inr is null or p_estimated_value_inr <= v_low_max then
    return greatest(0, v_stake_low);
  elsif p_estimated_value_inr <= v_med_max then
    return greatest(0, v_stake_med);
  else
    return greatest(0, v_stake_high);
  end if;
end;
$$;

grant execute on function public.compute_required_stake_karma(integer) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Internal Race-Safe Stake Hold / Release / Forfeit Helpers
-- ----------------------------------------------------------------------------
create or replace function public.hold_loan_stake(
  p_loan_id uuid
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans;
  v_stake integer := 0;
  v_avail integer := 0;
begin
  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found for stake hold.' using errcode = 'no_data_found';
  end if;

  if v_loan.stake_status = 'held' then
    return v_loan;
  end if;

  -- Serialize concurrent pickups by the same borrower so available_karma cannot double-spend
  perform 1
  from public.profiles
  where id = v_loan.borrower_id
  for update;

  v_stake := case
    when v_loan.stake_karma > 0 then v_loan.stake_karma
    else public.compute_required_stake_karma(v_loan.estimated_value_inr)
  end;

  if v_stake <= 0 then
    return v_loan;
  end if;

  select available_karma into v_avail
  from public.compute_user_karma_breakdown(v_loan.borrower_id);

  if coalesce(v_avail, 0) < v_stake then
    raise exception 'Insufficient available Karma (% available, % required as loan stake) to complete pickup.',
      coalesce(v_avail, 0), v_stake
      using errcode = 'check_violation';
  end if;

  insert into public.karma_ledger (
    user_id,
    delta,
    reason_code,
    description,
    ref_type,
    ref_id,
    entry_type,
    hold_group_id
  )
  values (
    v_loan.borrower_id,
    -v_stake,
    'stake_hold',
    'Karma stake held at pickup for "' || v_loan.item_title || '".',
    'loan',
    v_loan.id,
    'hold',
    v_loan.id
  )
  on conflict (user_id, hold_group_id, entry_type)
    where hold_group_id is not null and entry_type in ('hold', 'release', 'forfeit')
  do nothing;

  update public.loans
  set stake_karma = v_stake,
      stake_status = 'held',
      updated_at = now()
  where id = v_loan.id
  returning * into v_loan;

  perform public.log_event(
    v_loan.id,
    'stake_held',
    v_loan.status,
    v_loan.status,
    v_loan.borrower_id,
    'system',
    jsonb_build_object('stake_karma', v_stake)
  );

  return v_loan;
end;
$$;

revoke all on function public.hold_loan_stake(uuid) from public, anon, authenticated;

create or replace function public.release_loan_stake(
  p_loan_id uuid,
  p_actor_role text default 'system',
  p_actor_id uuid default null
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans;
begin
  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found or v_loan.stake_status <> 'held' or v_loan.stake_karma <= 0 then
    return v_loan;
  end if;

  insert into public.karma_ledger (
    user_id,
    delta,
    reason_code,
    description,
    ref_type,
    ref_id,
    entry_type,
    hold_group_id
  )
  values (
    v_loan.borrower_id,
    v_loan.stake_karma,
    'stake_release',
    'Karma stake released after clean return window for "' || v_loan.item_title || '".',
    'loan',
    v_loan.id,
    'release',
    v_loan.id
  )
  on conflict (user_id, hold_group_id, entry_type)
    where hold_group_id is not null and entry_type in ('hold', 'release', 'forfeit')
  do nothing;

  update public.loans
  set stake_status = 'released',
      stake_settled_at = now(),
      updated_at = now()
  where id = v_loan.id
  returning * into v_loan;

  perform public.log_event(
    v_loan.id,
    'stake_released',
    v_loan.status,
    v_loan.status,
    p_actor_id,
    p_actor_role,
    jsonb_build_object('stake_karma', v_loan.stake_karma)
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_loan.borrower_id,
    'karma_stake_released',
    'Karma stake released (+' || v_loan.stake_karma || ')',
    'Your ' || v_loan.stake_karma || ' Karma stake for "' || v_loan.item_title || '" is now available again.',
    'loan',
    v_loan.id
  );

  return v_loan;
end;
$$;

revoke all on function public.release_loan_stake(uuid, text, uuid) from public, anon, authenticated;

create or replace function public.forfeit_loan_stake(
  p_loan_id uuid,
  p_dispute_id uuid,
  p_actor_id uuid
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans;
begin
  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found or v_loan.stake_karma <= 0 then
    return v_loan;
  end if;

  if v_loan.stake_status = 'held' then
    -- Close borrower's hold permanently (delta = 0 since -stake was deducted at hold)
    insert into public.karma_ledger (
      user_id, delta, reason_code, description, ref_type, ref_id, entry_type, hold_group_id
    )
    values (
      v_loan.borrower_id,
      0,
      'stake_forfeit',
      'Held Karma stake forfeited for confirmed damage/loss on "' || v_loan.item_title || '".',
      'loan',
      v_loan.id,
      'forfeit',
      v_loan.id
    )
    on conflict (user_id, hold_group_id, entry_type)
      where hold_group_id is not null and entry_type in ('hold', 'release', 'forfeit')
    do nothing;

    -- Transfer forfeited stake to lender
    insert into public.karma_ledger (
      user_id, delta, reason_code, description, ref_type, ref_id, entry_type, hold_group_id
    )
    values (
      v_loan.lender_id,
      v_loan.stake_karma,
      'stake_forfeit_award',
      'Forfeited borrower Karma stake awarded after confirmed damage/loss on "' || v_loan.item_title || '".',
      'loan',
      v_loan.id,
      'forfeit',
      v_loan.id
    )
    on conflict (user_id, hold_group_id, entry_type)
      where hold_group_id is not null and entry_type in ('hold', 'release', 'forfeit')
    do nothing;
  elsif v_loan.stake_status = 'released' then
    -- If an appeal reverses an earlier release into confirmed damage/loss fault
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values
      (
        v_loan.borrower_id,
        -v_loan.stake_karma,
        'stake_forfeit',
        'Stake forfeited on appeal ruling for "' || v_loan.item_title || '".',
        'dispute',
        p_dispute_id
      ),
      (
        v_loan.lender_id,
        v_loan.stake_karma,
        'stake_forfeit_award',
        'Forfeited stake awarded on appeal ruling for "' || v_loan.item_title || '".',
        'dispute',
        p_dispute_id
      )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;
  else
    return v_loan;
  end if;

  update public.loans
  set stake_status = 'forfeited',
      stake_settled_at = now(),
      updated_at = now()
  where id = v_loan.id
  returning * into v_loan;

  perform public.log_event(
    v_loan.id,
    'stake_forfeited',
    v_loan.status,
    v_loan.status,
    p_actor_id,
    'admin',
    jsonb_build_object('dispute_id', p_dispute_id, 'stake_karma', v_loan.stake_karma)
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values
    (
      v_loan.borrower_id,
      'karma_stake_forfeited',
      'Karma stake forfeited (' || v_loan.stake_karma || ')',
      'Your ' || v_loan.stake_karma || ' Karma stake for "' || v_loan.item_title || '" was forfeited to the lender after dispute review.',
      'loan',
      v_loan.id
    ),
    (
      v_loan.lender_id,
      'karma_stake_awarded',
      'Forfeited Karma stake awarded (+' || v_loan.stake_karma || ')',
      'You received +' || v_loan.stake_karma || ' Karma from the borrower''s forfeited stake for "' || v_loan.item_title || '".',
      'loan',
      v_loan.id
    );

  return v_loan;
end;
$$;

revoke all on function public.forfeit_loan_stake(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.reverse_forfeited_loan_stake_on_appeal(
  p_loan_id uuid,
  p_dispute_id uuid,
  p_actor_id uuid
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans;
begin
  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found or v_loan.stake_status <> 'forfeited' or v_loan.stake_karma <= 0 then
    return v_loan;
  end if;

  insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
  values
    (
      v_loan.borrower_id,
      v_loan.stake_karma,
      'stake_forfeit_reversed',
      'Forfeited Karma stake restored after different-admin appeal on "' || v_loan.item_title || '".',
      'dispute',
      p_dispute_id
    ),
    (
      v_loan.lender_id,
      -v_loan.stake_karma,
      'stake_forfeit_award_reversed',
      'Forfeited stake award reversed after different-admin appeal on "' || v_loan.item_title || '".',
      'dispute',
      p_dispute_id
    )
  on conflict (user_id, reason_code, ref_id) where ref_id is not null
  do nothing;

  update public.loans
  set stake_status = 'released',
      stake_settled_at = now(),
      updated_at = now()
  where id = v_loan.id
  returning * into v_loan;

  perform public.log_event(
    v_loan.id,
    'stake_forfeit_reversed',
    v_loan.status,
    v_loan.status,
    p_actor_id,
    'admin',
    jsonb_build_object('dispute_id', p_dispute_id, 'stake_karma', v_loan.stake_karma)
  );

  return v_loan;
end;
$$;

revoke all on function public.reverse_forfeited_loan_stake_on_appeal(uuid, uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Enforce Available Karma >= Required Stake in Eligibility + Request/Accept
-- ----------------------------------------------------------------------------
create or replace function public.assert_borrow_eligible(
  p_borrower_id uuid,
  p_estimated_value_inr integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_blocking public.sanctions;
  v_overdue_cnt integer := 0;
  v_active_cnt integer := 0;
  v_completed_cnt integer := 0;
  v_avail_karma integer := 0;
  v_required_stake integer := public.compute_required_stake_karma(p_estimated_value_inr);
  v_max_active integer := public.get_policy_int('max_active_borrows', 2);
  v_min_returns integer := public.get_policy_int('new_user_loans_before_full_access', 2);
  v_low_max integer := public.get_policy_int('low_tier_max_value_inr', 500);
begin
  -- Serialize concurrent borrow requests/acceptances per borrower
  select * into v_profile
  from public.profiles
  where id = p_borrower_id
  for update;

  if not found
     or not public.is_allowed_campus_email(v_profile.email)
     or v_profile.deleted_at is not null
     or v_profile.is_suspended
     or not v_profile.onboarding_completed then
    raise exception 'Complete campus onboarding with an active @poornima.edu.in account to borrow.'
      using errcode = 'insufficient_privilege';
  end if;

  perform public.run_overdue_and_reminder_sweep(p_borrower_id);

  select count(*)::integer into v_overdue_cnt
  from public.loans
  where borrower_id = p_borrower_id
    and status = 'overdue';

  if v_overdue_cnt > 0 then
    raise exception 'Borrowing is locked while you have % overdue loan(s). Return the overdue item first to unlock borrowing.', v_overdue_cnt
      using errcode = 'check_violation';
  end if;

  select * into v_blocking
  from public.sanctions
  where user_id = p_borrower_id
    and lifted_at is null
    and starts_at <= now()
    and (ends_at is null or ends_at > now())
    and sanction_type in ('borrow_lock', 'temp_suspension', 'ban')
  order by created_at desc
  limit 1;

  if found then
    raise exception '%', v_blocking.reason using errcode = 'check_violation';
  end if;

  select count(*)::integer into v_active_cnt
  from public.loans
  where borrower_id = p_borrower_id
    and status in ('accepted', 'handed_over', 'overdue', 'disputed');

  if v_active_cnt >= v_max_active then
    raise exception 'Active borrow cap reached (%/% active loans). Complete a return before borrowing another item.', v_active_cnt, v_max_active
      using errcode = 'check_violation';
  end if;

  if p_estimated_value_inr is not null and p_estimated_value_inr > v_low_max then
    select count(*)::integer into v_completed_cnt
    from public.loans
    where borrower_id = p_borrower_id
      and status = 'returned';

    if v_completed_cnt < v_min_returns then
      raise exception 'New members with fewer than % completed returns can only borrow items valued up to ₹%. Complete % more return(s) on Low-tier items first.', v_min_returns, v_low_max, (v_min_returns - v_completed_cnt)
        using errcode = 'check_violation';
    end if;
  end if;

  if v_required_stake > 0 then
    select available_karma into v_avail_karma
    from public.compute_user_karma_breakdown(p_borrower_id);

    if coalesce(v_avail_karma, 0) < v_required_stake then
      raise exception 'Not enough available Karma (% available, % required as loan stake). List an item or complete a return to free Karma.',
        coalesce(v_avail_karma, 0), v_required_stake
        using errcode = 'check_violation';
    end if;
  end if;
end;
$$;

revoke all on function public.assert_borrow_eligible(uuid, integer) from public, anon, authenticated;

-- Update request_listing_loan to snapshot stake_karma cleanly
create or replace function public.request_listing_loan(
  p_listing_id uuid,
  p_due_at timestamptz,
  p_meetup_point_id uuid default null,
  p_note text default ''
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_listing public.listings;
  v_loan public.loans;
  v_stake integer := 0;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_due_at <= now() then
    raise exception 'Return time must be in the future.' using errcode = 'check_violation';
  end if;

  select * into v_listing
  from public.listings
  where id = p_listing_id and deleted_at is null and is_hidden = false
  for update;

  if not found then
    raise exception 'Listing not found.' using errcode = 'no_data_found';
  end if;

  if public.is_blocked_between(v_listing.owner_id, v_uid) then
    raise exception 'You cannot borrow from a blocked user.' using errcode = 'insufficient_privilege';
  end if;

  if v_listing.is_frozen_dispute then
    raise exception 'This item is temporarily frozen while an active dispute is being resolved.'
      using errcode = 'check_violation';
  end if;

  if v_listing.available_until is not null and v_listing.available_until <= now() then
    update public.listings set is_available = false, updated_at = now() where id = p_listing_id;
    raise exception 'This listing has passed its available-until date and is now unavailable.'
      using errcode = 'check_violation';
  end if;

  if v_listing.owner_id = v_uid then
    raise exception 'You cannot request your own listing.' using errcode = 'check_violation';
  end if;

  if not v_listing.is_available then
    raise exception 'This item is currently unavailable.' using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.loans
    where listing_id = p_listing_id
      and status in ('accepted', 'handed_over', 'overdue', 'disputed')
  ) then
    raise exception 'This item is already in an active loan.' using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.loans
    where listing_id = p_listing_id
      and borrower_id = v_uid
      and status = 'requested'
  ) then
    raise exception 'You already have a pending request for this item.' using errcode = 'check_violation';
  end if;

  perform public.assert_borrow_eligible(v_uid, v_listing.estimated_value_inr);
  v_stake := public.compute_required_stake_karma(v_listing.estimated_value_inr);

  insert into public.loans (
    listing_id,
    lender_id,
    borrower_id,
    item_title,
    estimated_value_inr,
    stake_karma,
    stake_status,
    accessories_snapshot,
    meetup_point_id,
    borrower_note,
    status,
    due_at
  )
  values (
    p_listing_id,
    v_listing.owner_id,
    v_uid,
    v_listing.title,
    v_listing.estimated_value_inr,
    v_stake,
    'none',
    coalesce(v_listing.accessories, '[]'::jsonb),
    p_meetup_point_id,
    btrim(coalesce(p_note, '')),
    'requested',
    p_due_at
  )
  returning * into v_loan;

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_listing.owner_id,
    'loan_requested',
    'New item request',
    'A Padosi sent a request for "' || v_listing.title || '".',
    'loan',
    v_loan.id
  );

  return v_loan;
end;
$$;

-- Update accept_request_offer to snapshot stake_karma cleanly
create or replace function public.accept_request_offer(
  p_request_id uuid,
  p_offer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_request public.borrow_requests;
  v_offer public.request_offers;
  v_listing public.listings;
  v_loan public.loans;
  v_est_value integer;
  v_accessories jsonb := '[]'::jsonb;
  v_stake integer := 0;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  select * into v_request
  from public.borrow_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Borrow request not found.' using errcode = 'no_data_found';
  end if;

  if v_request.borrower_id <> v_uid then
    raise exception 'Only the borrower who posted this request can accept an offer.' using errcode = 'insufficient_privilege';
  end if;

  if v_request.status <> 'open' then
    raise exception 'This request is no longer open.' using errcode = 'check_violation';
  end if;

  select * into v_offer
  from public.request_offers
  where id = p_offer_id and request_id = p_request_id
  for update;

  if not found then
    raise exception 'Offer not found for this request.' using errcode = 'no_data_found';
  end if;

  if v_offer.status <> 'pending' then
    raise exception 'Only pending offers can be accepted.' using errcode = 'check_violation';
  end if;

  if v_offer.lender_id = v_uid then
    raise exception 'You cannot accept your own offer.' using errcode = 'check_violation';
  end if;

  if public.is_blocked_between(v_request.borrower_id, v_offer.lender_id) then
    raise exception 'Cannot accept an offer from a blocked user.' using errcode = 'insufficient_privilege';
  end if;

  if v_offer.listing_id is not null then
    select * into v_listing from public.listings where id = v_offer.listing_id for update;
    if found and v_listing.is_frozen_dispute then
      raise exception 'This linked item is frozen while a dispute is under review.'
        using errcode = 'check_violation';
    end if;
    if exists (
      select 1 from public.loans
      where listing_id = v_offer.listing_id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'The linked item is already in an active loan.' using errcode = 'check_violation';
    end if;

    v_est_value := v_listing.estimated_value_inr;
    v_accessories := coalesce(v_listing.accessories, '[]'::jsonb);
  end if;

  perform public.assert_borrow_eligible(v_request.borrower_id, v_est_value);
  v_stake := public.compute_required_stake_karma(v_est_value);

  perform set_config('app.request_rpc', 'on', true);

  update public.request_offers
  set status = 'accepted', updated_at = now()
  where id = p_offer_id;

  update public.request_offers
  set status = 'declined', updated_at = now()
  where request_id = p_request_id and id <> p_offer_id and status = 'pending';

  update public.borrow_requests
  set status = 'accepted',
      accepted_offer_id = p_offer_id,
      updated_at = now()
  where id = p_request_id
  returning * into v_request;

  insert into public.loans (
    listing_id,
    request_id,
    lender_id,
    borrower_id,
    item_title,
    estimated_value_inr,
    stake_karma,
    stake_status,
    accessories_snapshot,
    meetup_point_id,
    borrower_note,
    status,
    due_at,
    accepted_at
  )
  values (
    v_offer.listing_id,
    v_request.id,
    v_offer.lender_id,
    v_request.borrower_id,
    v_request.title,
    v_est_value,
    v_stake,
    'none',
    coalesce(v_accessories, '[]'::jsonb),
    coalesce(v_offer.meetup_point_id, v_request.meetup_point_id),
    v_offer.message,
    'accepted',
    greatest(v_request.needed_until, now() + interval '1 hour'),
    now()
  )
  returning * into v_loan;

  if v_offer.listing_id is not null then
    update public.listings
    set is_available = false, updated_at = now()
    where id = v_offer.listing_id;
  end if;

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_offer.lender_id,
    'offer_accepted',
    'Offer accepted!',
    'Your offer for "' || v_request.title || '" was accepted. Coordinate QR pickup.',
    'loan',
    v_loan.id
  );

  return jsonb_build_object(
    'request', to_jsonb(v_request),
    'accepted_offer_id', p_offer_id,
    'loan_id', v_loan.id
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Hold Stake at Pickup (QR & Lender-Attested)
-- ----------------------------------------------------------------------------
create or replace function public.confirm_handover_qr(
  p_loan_id uuid,
  p_phase text,
  p_nonce text,
  p_exp bigint,
  p_sig text,
  p_borrower_photo_path text,
  p_checklist jsonb default '[]'::jsonb,
  p_photo_angles text[] default array['overview', 'detail']::text[]
)
returns public.loans
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_listing public.listings;
  v_handover public.handovers;
  v_token public.handover_tokens;
  v_secret text;
  v_expected_sig text;
  v_nonce_hash text;
  v_prev_status text;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase not in ('pickup', 'return') then
    raise exception 'Invalid handover phase.' using errcode = 'check_violation';
  end if;

  if not public.is_valid_handover_photo_path(p_loan_id, p_phase, p_borrower_photo_path) then
    raise exception 'Invalid borrower condition photo path.' using errcode = 'check_violation';
  end if;

  if coalesce(array_length(p_photo_angles, 1), 0) < 1 then
    raise exception 'Confirm required photo angles before completing handover.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.borrower_id <> v_uid then
    raise exception 'Only the borrower can scan and confirm this handover QR.' using errcode = 'insufficient_privilege';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Handover blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase = 'pickup' then
    if v_loan.status <> 'accepted' then
      raise exception 'Loan is not ready for pickup (status: %).', v_loan.status using errcode = 'check_violation';
    end if;
    if v_loan.listing_id is not null then
      select * into v_listing from public.listings where id = v_loan.listing_id for update;
      if found and v_listing.is_frozen_dispute then
        raise exception 'Pickup blocked: item is frozen due to an active dispute.' using errcode = 'check_violation';
      end if;
      if exists (
        select 1 from public.loans
        where listing_id = v_loan.listing_id
          and id <> v_loan.id
          and status in ('accepted', 'handed_over', 'overdue', 'disputed')
      ) then
        raise exception 'Pickup blocked: item is already in another active loan.' using errcode = 'check_violation';
      end if;
    end if;
  end if;

  if p_phase = 'return' and v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Loan is not active for return.' using errcode = 'check_violation';
  end if;

  if not public.checklist_covers_snapshot(v_loan.accessories_snapshot, p_checklist) then
    raise exception 'Confirm every listed accessory in the checklist before confirming handover.'
      using errcode = 'check_violation';
  end if;

  select value into v_secret from private.app_secrets where key = 'qr_hmac_secret';
  v_expected_sig := encode(
    hmac((p_loan_id::text || ':' || p_phase || ':' || p_nonce || ':' || p_exp::text)::bytea, v_secret::bytea, 'sha256'),
    'hex'
  );

  if v_expected_sig <> lower(btrim(coalesce(p_sig, ''))) then
    raise exception 'Invalid QR signature.' using errcode = 'check_violation';
  end if;

  if extract(epoch from now())::bigint > p_exp then
    raise exception 'QR code expired (2-minute limit). Ask lender to generate a new QR.' using errcode = 'check_violation';
  end if;

  v_nonce_hash := encode(digest(p_nonce, 'sha256'), 'hex');

  select * into v_token
  from public.handover_tokens
  where loan_id = p_loan_id
    and phase = p_phase
    and nonce_hash = v_nonce_hash
    and used_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'QR code already used or expired.' using errcode = 'check_violation';
  end if;

  select * into v_handover
  from public.handovers
  where loan_id = p_loan_id and phase = p_phase
  for update;

  if not found or v_handover.lender_photo_path is null then
    raise exception 'Lender condition photo missing.' using errcode = 'check_violation';
  end if;

  if v_handover.confirmed_at is not null then
    raise exception 'Handover already confirmed.' using errcode = 'check_violation';
  end if;

  update public.handover_tokens
  set used_at = now()
  where id = v_token.id;

  update public.handovers
  set method = 'qr',
      confirmed_by = 'qr',
      borrower_photo_path = p_borrower_photo_path,
      borrower_photo_at = now(),
      borrower_checklist = coalesce(p_checklist, '[]'::jsonb),
      borrower_photo_angles = p_photo_angles,
      confirmed_at = now()
  where id = v_handover.id;

  if p_phase = 'pickup' then
    update public.loans
    set status = 'handed_over',
        handed_over_at = now(),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    v_loan := public.hold_loan_stake(v_loan.id);

    perform public.log_event(
      v_loan.id,
      'pickup_confirmed_qr',
      'accepted',
      'handed_over',
      v_uid,
      'borrower',
      jsonb_build_object(
        'method', 'qr',
        'accessories', p_checklist,
        'photo_angles', p_photo_angles,
        'stake_karma', v_loan.stake_karma
      )
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.lender_id,
      'loan_handed_over',
      'Pickup confirmed via QR',
      'Pickup for "' || v_loan.item_title || '" is verified with condition photos.',
      'loan',
      v_loan.id
    );
  else
    v_prev_status := v_loan.status;
    update public.loans
    set status = 'returned',
        returned_at = now(),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null then
      update public.listings
      set is_available = true, updated_at = now()
      where id = v_loan.listing_id;
    end if;

    if v_loan.request_id is not null then
      perform set_config('app.request_rpc', 'on', true);
      update public.borrow_requests
      set status = 'fulfilled', updated_at = now()
      where id = v_loan.request_id;
    end if;

    if not exists (
      select 1 from public.loans
      where borrower_id = v_loan.borrower_id
        and id <> v_loan.id
        and status = 'overdue'
    ) then
      update public.sanctions
      set lifted_at = now(),
          lift_reason = 'Overdue item returned.'
      where user_id = v_loan.borrower_id
        and source_type = 'system'
        and sanction_type = 'borrow_lock'
        and lifted_at is null;
    end if;

    perform public.award_return_karma(v_loan);

    perform public.log_event(
      v_loan.id,
      'return_confirmed_qr',
      v_prev_status,
      'returned',
      v_uid,
      'borrower',
      jsonb_build_object(
        'method', 'qr',
        'accessories', p_checklist,
        'photo_angles', p_photo_angles,
        'late_return', (v_loan.returned_at > v_loan.due_at)
      )
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.lender_id,
      'loan_returned',
      'Return confirmed via QR',
      'Return for "' || v_loan.item_title || '" is verified and Karma updated.',
      'loan',
      v_loan.id
    );
  end if;

  return v_loan;
end;
$$;

create or replace function public.lender_attest_pickup(
  p_loan_id uuid,
  p_photo_path text,
  p_checklist jsonb default '[]'::jsonb,
  p_photo_angles text[] default array['overview', 'detail']::text[]
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_listing public.listings;
  v_confirm_hours integer := public.get_policy_int('handover_confirm_window_hours', 24);
  v_deadline timestamptz := now() + make_interval(hours => v_confirm_hours);
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if not public.is_valid_handover_photo_path(p_loan_id, 'pickup', p_photo_path) then
    raise exception 'Invalid lender condition photo path.' using errcode = 'check_violation';
  end if;

  if coalesce(array_length(p_photo_angles, 1), 0) < 1 then
    raise exception 'Confirm required photo angles before attesting handover.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.lender_id <> v_uid then
    raise exception 'Only the lender can confirm handed over without QR scan.' using errcode = 'insufficient_privilege';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Handover blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status <> 'accepted' then
    raise exception 'Attested pickup requires an accepted loan (current: %).', v_loan.status
      using errcode = 'check_violation';
  end if;

  if v_loan.listing_id is not null then
    select * into v_listing from public.listings where id = v_loan.listing_id for update;
    if found and v_listing.is_frozen_dispute then
      raise exception 'Pickup blocked: item is frozen due to an active dispute.' using errcode = 'check_violation';
    end if;
    if exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'Pickup blocked: item is already in another active loan.' using errcode = 'check_violation';
    end if;
  end if;

  if not public.checklist_covers_snapshot(v_loan.accessories_snapshot, p_checklist) then
    raise exception 'Confirm all included accessories before marking handed over.' using errcode = 'check_violation';
  end if;

  insert into public.handovers (
    loan_id,
    phase,
    method,
    lender_photo_path,
    lender_photo_at,
    attested_at,
    confirm_deadline,
    confirmed_at,
    confirmed_by,
    lender_checklist,
    lender_photo_angles
  )
  values (
    p_loan_id,
    'pickup',
    'lender_attested',
    p_photo_path,
    now(),
    now(),
    v_deadline,
    null,
    null,
    coalesce(p_checklist, '[]'::jsonb),
    p_photo_angles
  )
  on conflict (loan_id, phase) do update
  set method = 'lender_attested',
      lender_photo_path = excluded.lender_photo_path,
      lender_photo_at = excluded.lender_photo_at,
      attested_at = excluded.attested_at,
      confirm_deadline = excluded.confirm_deadline,
      confirmed_at = null,
      confirmed_by = null,
      lender_checklist = excluded.lender_checklist,
      lender_photo_angles = excluded.lender_photo_angles
  where public.handovers.confirmed_at is null;

  if not found then
    raise exception 'Pickup handover is already confirmed.' using errcode = 'check_violation';
  end if;

  update public.loans
  set status = 'handed_over',
      handed_over_at = now(),
      updated_at = now()
  where id = p_loan_id
  returning * into v_loan;

  v_loan := public.hold_loan_stake(v_loan.id);

  perform public.log_event(
    v_loan.id,
    'pickup_lender_attested',
    'accepted',
    'handed_over',
    v_uid,
    'lender',
    jsonb_build_object(
      'method', 'lender_attested',
      'confirm_deadline', v_deadline,
      'accessories', p_checklist,
      'photo_angles', p_photo_angles,
      'stake_karma', v_loan.stake_karma
    )
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_loan.borrower_id,
    'lender_attested_pending',
    'Confirm item pickup within ' || v_confirm_hours::text || 'h',
    'Lender marked "' || v_loan.item_title || '" as handed over without QR. Confirm receipt or dispute within ' || v_confirm_hours::text || ' hours.',
    'loan',
    v_loan.id
  );

  return v_loan;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Forfeit / Release / Appeal Reversal on Dispute Decisions
-- ----------------------------------------------------------------------------
create or replace function public.apply_dispute_decision_effects(
  p_dispute public.loan_disputes,
  p_loan public.loans,
  p_admin_id uuid,
  p_outcome text,
  p_fault_party text,
  p_suspension_days integer,
  p_reason text,
  p_is_frivolous boolean,
  p_mark_item_lost boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fault_user uuid := null;
  v_lost_penalty integer := public.get_policy_int('karma_dispute_lost', -15);
  v_friv_penalty integer := public.get_policy_int('karma_frivolous_dispute', -10);
  v_lost boolean := coalesce(p_mark_item_lost, false) and p_outcome <> 'no_fault';
  v_ends_at timestamptz := null;
  v_confirm_damage_loss boolean := false;
begin
  if p_fault_party = 'borrower' then
    v_fault_user := p_loan.borrower_id;
  elsif p_fault_party = 'lender' then
    v_fault_user := p_loan.lender_id;
  end if;

  if p_outcome in ('karma_penalty', 'temp_suspension', 'ban') and v_fault_user is not null then
    if v_lost_penalty < 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_fault_user,
        v_lost_penalty,
        'dispute_penalty',
        'Dispute ruled against user (' || p_outcome || ') on "' || p_loan.item_title || '": ' || p_reason,
        'dispute',
        p_dispute.id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;

    delete from public.user_badges
    where user_id = v_fault_user and badge_code = 'trusted_lender';
  end if;

  if p_outcome in ('warning', 'karma_penalty', 'temp_suspension', 'ban') and v_fault_user is not null then
    if p_outcome = 'temp_suspension' then
      v_ends_at := now() + make_interval(days => p_suspension_days);
    end if;

    insert into public.sanctions (
      user_id,
      sanction_type,
      reason,
      source_type,
      issued_by,
      loan_id,
      dispute_id,
      ends_at,
      is_appealable
    )
    values (
      v_fault_user,
      p_outcome,
      left('Dispute outcome (' || p_outcome || '): ' || p_reason, 500),
      'admin',
      p_admin_id,
      p_loan.id,
      p_dispute.id,
      v_ends_at,
      true
    );

    if p_outcome in ('temp_suspension', 'ban') then
      update public.profiles
      set is_suspended = true, updated_at = now()
      where id = v_fault_user;
    end if;
  end if;

  if p_is_frivolous and v_friv_penalty < 0 then
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      p_dispute.opened_by,
      v_friv_penalty,
      'frivolous_dispute',
      'Dispute marked frivolous or false on "' || p_loan.item_title || '".',
      'dispute',
      p_dispute.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;

    insert into public.sanctions (
      user_id,
      sanction_type,
      reason,
      source_type,
      issued_by,
      loan_id,
      dispute_id,
      is_appealable
    )
    values (
      p_dispute.opened_by,
      'karma_penalty',
      left('Frivolous/false dispute penalty on "' || p_loan.item_title || '".', 500),
      'admin',
      p_admin_id,
      p_loan.id,
      p_dispute.id,
      true
    );
  end if;

  update public.loans
  set status = 'returned',
      returned_at = coalesce(returned_at, now()),
      dispute_fault_user_id = case
        when p_outcome in ('karma_penalty', 'temp_suspension', 'ban') then v_fault_user
        else null
      end,
      dispute_reason = left(p_reason, 500),
      is_item_permanently_lost = v_lost,
      updated_at = now()
  where id = p_loan.id;

  -- Stake settlement: forfeit ONLY on admin-confirmed borrower damage/loss ruling;
  -- otherwise release held stake back to borrower cleanly upon closure.
  v_confirm_damage_loss := (
    p_fault_party = 'borrower'
    and p_outcome in ('karma_penalty', 'temp_suspension', 'ban')
    and (
      p_dispute.category in ('damage', 'loss', 'missing_accessory', 'not_as_described')
      or v_lost
    )
  );

  if v_confirm_damage_loss then
    perform public.forfeit_loan_stake(p_loan.id, p_dispute.id, p_admin_id);
  elsif p_loan.stake_status = 'held' then
    perform public.release_loan_stake(p_loan.id, 'admin', p_admin_id);
  end if;

  if p_loan.listing_id is not null then
    update public.listings
    set is_frozen_dispute = false,
        is_available = case
          when v_lost then false
          when exists (
            select 1 from public.loans l2
            where l2.listing_id = p_loan.listing_id
              and l2.id <> p_loan.id
              and l2.status in ('accepted', 'handed_over', 'overdue', 'disputed')
          ) then false
          else true
        end,
        updated_at = now()
    where id = p_loan.listing_id;
  end if;

  if not exists (
    select 1 from public.loans
    where borrower_id = p_loan.borrower_id
      and id <> p_loan.id
      and status = 'overdue'
  ) then
    update public.sanctions
    set lifted_at = now(),
        lift_reason = 'Dispute resolved and loan closed.'
    where user_id = p_loan.borrower_id
      and source_type = 'system'
      and sanction_type = 'borrow_lock'
      and lifted_at is null;
  end if;
end;
$$;

revoke all on function public.apply_dispute_decision_effects(
  public.loan_disputes, public.loans, uuid, text, text, integer, text, boolean, boolean
) from public, anon, authenticated;

create or replace function public.admin_decide_appeal(
  p_dispute_id uuid,
  p_outcome text,
  p_fault_party text default 'none',
  p_suspension_days integer default null,
  p_appeal_decision_reason text default '',
  p_is_frivolous boolean default false,
  p_mark_item_lost boolean default false
)
returns public.loan_disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_dispute public.loan_disputes;
  v_loan public.loans;
  v_clean_reason text := btrim(coalesce(p_appeal_decision_reason, ''));
  v_prev_fault_user uuid := null;
  v_prev_lost_pen integer := 0;
  v_prev_friv_pen integer := 0;
  v_retention_days integer := public.get_policy_int('closed_dispute_retention_days', 30);
  v_new_damage_loss boolean := false;
begin
  if not public.is_admin() then
    raise exception 'Only admins can decide appeals.' using errcode = 'insufficient_privilege';
  end if;

  if p_outcome not in ('no_fault', 'warning', 'karma_penalty', 'temp_suspension', 'ban') then
    raise exception 'Invalid fixed appeal outcome.' using errcode = 'check_violation';
  end if;

  if p_outcome = 'no_fault' and p_fault_party <> 'none' then
    raise exception 'Fault party must be none for a no_fault outcome.' using errcode = 'check_violation';
  end if;

  if p_outcome <> 'no_fault' and p_fault_party not in ('borrower', 'lender') then
    raise exception 'Select borrower or lender as fault party for sanction outcomes.' using errcode = 'check_violation';
  end if;

  if p_outcome = 'temp_suspension' and (p_suspension_days is null or p_suspension_days < 1 or p_suspension_days > 365) then
    raise exception 'Temporary suspension requires 1 to 365 days.' using errcode = 'check_violation';
  end if;

  if char_length(v_clean_reason) < 5 then
    raise exception 'Written appeal decision reason (at least 5 characters) is required.'
      using errcode = 'check_violation';
  end if;

  select * into v_dispute
  from public.loan_disputes
  where id = p_dispute_id
  for update;

  if not found then
    raise exception 'Dispute not found.' using errcode = 'no_data_found';
  end if;

  if v_dispute.status <> 'appealed' then
    raise exception 'Only appealed disputes can receive an appeal ruling.' using errcode = 'check_violation';
  end if;

  if v_dispute.decided_by = v_uid then
    raise exception 'Appeal must be reviewed by a different admin than the original decider.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_loan
  from public.loans
  where id = v_dispute.loan_id
  for update;

  if not found then
    raise exception 'Linked loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid in (v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Admins cannot adjudicate an appeal on their own loan.' using errcode = 'insufficient_privilege';
  end if;

  update public.sanctions
  set lifted_at = now(),
      lifted_by = v_uid,
      lift_reason = 'Superseded by appeal decision.'
  where dispute_id = p_dispute_id
    and source_type = 'admin'
    and lifted_at is null;

  if v_dispute.fault_party = 'borrower' then
    v_prev_fault_user := v_loan.borrower_id;
  elsif v_dispute.fault_party = 'lender' then
    v_prev_fault_user := v_loan.lender_id;
  end if;

  if v_prev_fault_user is not null and (
    p_outcome in ('no_fault', 'warning') or p_fault_party is distinct from v_dispute.fault_party
  ) then
    select coalesce(-sum(delta), 0)::integer into v_prev_lost_pen
    from public.karma_ledger
    where user_id = v_prev_fault_user
      and reason_code = 'dispute_penalty'
      and ref_id = p_dispute_id;

    if v_prev_lost_pen > 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_prev_fault_user,
        v_prev_lost_pen,
        'dispute_appeal_reversal',
        'Dispute penalty reversed on different-admin appeal for "' || v_loan.item_title || '".',
        'dispute',
        p_dispute_id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;
  end if;

  if v_dispute.is_frivolous and not coalesce(p_is_frivolous, false) then
    select coalesce(-sum(delta), 0)::integer into v_prev_friv_pen
    from public.karma_ledger
    where user_id = v_dispute.opened_by
      and reason_code = 'frivolous_dispute'
      and ref_id = p_dispute_id;

    if v_prev_friv_pen > 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_dispute.opened_by,
        v_prev_friv_pen,
        'frivolous_dispute_reversed',
        'Frivolous dispute penalty reversed on appeal for "' || v_loan.item_title || '".',
        'dispute',
        p_dispute_id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;
  end if;

  v_new_damage_loss := (
    p_fault_party = 'borrower'
    and p_outcome in ('karma_penalty', 'temp_suspension', 'ban')
    and (
      v_dispute.category in ('damage', 'loss', 'missing_accessory', 'not_as_described')
      or coalesce(p_mark_item_lost, false)
    )
  );

  if v_loan.stake_status = 'forfeited' and not v_new_damage_loss then
    v_loan := public.reverse_forfeited_loan_stake_on_appeal(v_loan.id, p_dispute_id, v_uid);
  end if;

  update public.loan_disputes
  set appeal_outcome = p_outcome,
      appeal_fault_party = p_fault_party,
      appeal_suspension_days = case when p_outcome = 'temp_suspension' then p_suspension_days else null end,
      appeal_is_frivolous = coalesce(p_is_frivolous, false),
      appeal_decision_reason = v_clean_reason,
      appeal_decided_by = v_uid,
      appeal_decided_at = now(),
      status = 'appeal_decided',
      evidence_purge_after = now() + make_interval(days => v_retention_days),
      updated_at = now()
  where id = p_dispute_id
  returning * into v_dispute;

  perform public.apply_dispute_decision_effects(
    v_dispute,
    v_loan,
    v_uid,
    p_outcome,
    p_fault_party,
    p_suspension_days,
    v_clean_reason,
    coalesce(p_is_frivolous, false),
    coalesce(p_mark_item_lost, false)
  );

  update public.profiles p
  set is_suspended = exists (
    select 1 from public.sanctions s
    where s.user_id = p.id
      and s.sanction_type in ('temp_suspension', 'ban')
      and s.lifted_at is null
      and s.starts_at <= now()
      and (s.ends_at is null or s.ends_at > now())
  ),
  updated_at = now()
  where p.id in (v_loan.lender_id, v_loan.borrower_id);

  insert into public.admin_audit_logs (admin_id, action, target_type, target_id, details)
  values (
    v_uid,
    'admin_decide_appeal',
    'dispute',
    v_dispute.id,
    jsonb_build_object(
      'loan_id', v_loan.id,
      'original_admin', v_dispute.decided_by,
      'appeal_outcome', p_outcome,
      'appeal_fault_party', p_fault_party,
      'suspension_days', p_suspension_days,
      'appeal_is_frivolous', coalesce(p_is_frivolous, false),
      'reason', v_clean_reason
    )
  );

  perform public.log_event(
    v_loan.id,
    'dispute_appeal_decided',
    'returned',
    'returned',
    v_uid,
    'admin',
    jsonb_build_object(
      'dispute_id', v_dispute.id,
      'appeal_outcome', p_outcome,
      'appeal_fault_party', p_fault_party
    )
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values
    (
      v_loan.borrower_id,
      'dispute_appeal_decided',
      'Appeal decision: ' || replace(p_outcome, '_', ' '),
      'Appeal ruling for "' || v_loan.item_title || '" (Fault: ' || p_fault_party || '). Reason: ' || v_clean_reason,
      'loan',
      v_loan.id
    ),
    (
      v_loan.lender_id,
      'dispute_appeal_decided',
      'Appeal decision: ' || replace(p_outcome, '_', ' '),
      'Appeal ruling for "' || v_loan.item_title || '" (Fault: ' || p_fault_party || '). Reason: ' || v_clean_reason,
      'loan',
      v_loan.id
    );

  return v_dispute;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Auto-Release Clean Returned Stakes Inside Sweep RPC (returned_at + 48h)
-- ----------------------------------------------------------------------------
create or replace function public.release_eligible_loan_stakes(
  p_scope_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dispute_window_h integer := public.get_policy_int('dispute_window_after_return_hours', 48);
  v_loan public.loans;
  v_count integer := 0;
begin
  for v_loan in
    select l.*
    from public.loans l
    where l.status = 'returned'
      and l.stake_status = 'held'
      and l.stake_karma > 0
      and l.returned_at is not null
      and l.returned_at + make_interval(hours => v_dispute_window_h) <= now()
      and (p_scope_user_id is null or l.borrower_id = p_scope_user_id or l.lender_id = p_scope_user_id)
      and not exists (
        select 1
        from public.loan_disputes d
        where d.loan_id = l.id
          and d.status in ('open', 'awaiting_admin', 'appealed')
      )
    for update of l skip locked
  loop
    perform public.release_loan_stake(v_loan.id, 'system', null);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.release_eligible_loan_stakes(uuid) from public, anon, authenticated;

-- Wrap run_overdue_and_reminder_sweep so auto-release runs alongside existing sweep work
create or replace function public.run_overdue_and_reminder_sweep(
  p_scope_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_schedule jsonb := public.get_policy_json(
    'reminder_schedule_hours',
    '{"before_due": [-24, 0], "after_due": [24, 72]}'::jsonb
  );
  v_before_h integer := abs(coalesce((v_schedule -> 'before_due' ->> 0)::integer, -24));
  v_due_h integer := coalesce((v_schedule -> 'before_due' ->> 1)::integer, 0);
  v_over_1_h integer := coalesce((v_schedule -> 'after_due' ->> 0)::integer, 24);
  v_over_2_h integer := coalesce((v_schedule -> 'after_due' ->> 1)::integer, 72);
  v_flag_days integer := public.get_policy_int('overdue_flag_to_admin_days', 7);
  v_loan public.loans;
  v_admin record;
  v_created integer := 0;
  v_row_count integer;
begin
  perform public.process_pending_attested_handovers();
  perform public.release_eligible_loan_stakes(p_scope_user_id);

  update public.sanctions
  set lifted_at = now(),
      lift_reason = 'Temporary suspension period expired.'
  where sanction_type = 'temp_suspension'
    and lifted_at is null
    and ends_at is not null
    and ends_at <= now()
    and (p_scope_user_id is null or user_id = p_scope_user_id);

  update public.profiles p
  set is_suspended = false,
      updated_at = now()
  where p.is_suspended = true
    and p.deleted_at is null
    and (p_scope_user_id is null or p.id = p_scope_user_id)
    and not exists (
      select 1 from public.sanctions s
      where s.user_id = p.id
        and s.sanction_type in ('temp_suspension', 'ban')
        and s.lifted_at is null
        and s.starts_at <= now()
        and (s.ends_at is null or s.ends_at > now())
    )
    and exists (
      select 1 from public.sanctions s_old
      where s_old.user_id = p.id
        and s_old.sanction_type in ('temp_suspension', 'ban')
        and s_old.lift_reason = 'Temporary suspension period expired.'
    );

  if p_scope_user_id is null then
    perform public.purge_expired_dispute_evidence();
  end if;

  for v_loan in
    select l.*
    from public.loans l
    where l.status = 'handed_over'
      and l.due_at <= now() - make_interval(hours => v_due_h)
      and (p_scope_user_id is null or l.borrower_id = p_scope_user_id or l.lender_id = p_scope_user_id)
      and not exists (
        select 1
        from public.handovers h
        where h.loan_id = l.id
          and h.phase = 'pickup'
          and h.method = 'lender_attested'
          and h.confirmed_at is null
          and h.confirm_deadline > now()
      )
    for update of l skip locked
  loop
    update public.loans
    set status = 'overdue',
        updated_at = now()
    where id = v_loan.id;

    insert into public.sanctions (
      user_id, sanction_type, reason, source_type, loan_id, is_appealable
    )
    values (
      v_loan.borrower_id,
      'borrow_lock',
      'Automatic borrow lock: "' || v_loan.item_title || '" is overdue. Return the item to unlock borrowing.',
      'system',
      v_loan.id,
      false
    )
    on conflict (user_id, loan_id, sanction_type)
      where source_type = 'system' and sanction_type = 'borrow_lock' and loan_id is not null and lifted_at is null
    do nothing;

    perform public.log_event(
      v_loan.id,
      'marked_overdue',
      'handed_over',
      'overdue',
      null,
      'system',
      jsonb_build_object('due_at', v_loan.due_at)
    );
  end loop;

  for v_loan in
    select l.*
    from public.loans l
    where l.status in ('handed_over', 'overdue')
      and (p_scope_user_id is null or l.borrower_id = p_scope_user_id or l.lender_id = p_scope_user_id)
      and not exists (
        select 1
        from public.handovers h
        where h.loan_id = l.id
          and h.phase = 'pickup'
          and h.method = 'lender_attested'
          and h.confirmed_at is null
          and h.confirm_deadline > now()
      )
  loop
    if now() >= v_loan.due_at - make_interval(hours => v_before_h) and now() < v_loan.due_at then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      select
        v_loan.borrower_id,
        'reminder_24h',
        'Return due within ' || v_before_h::text || 'h',
        'Please plan to return "' || v_loan.item_title || '" before the due time.',
        'loan',
        v_loan.id
      where not exists (
        select 1 from public.notifications n
        where n.user_id = v_loan.borrower_id and n.ref_id = v_loan.id and n.type = 'reminder_24h'
      );
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;
    end if;

    if now() >= v_loan.due_at then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      select
        v_loan.borrower_id,
        'reminder_due',
        'Item return is due now',
        '"' || v_loan.item_title || '" has reached its return time. Meet the lender to scan the return QR.',
        'loan',
        v_loan.id
      where not exists (
        select 1 from public.notifications n
        where n.user_id = v_loan.borrower_id and n.ref_id = v_loan.id and n.type = 'reminder_due'
      );
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;
    end if;

    if now() >= v_loan.due_at + make_interval(hours => v_over_1_h) then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      select
        v_loan.borrower_id,
        'reminder_overdue',
        'Loan overdue (+1d) — return required',
        'Borrowing is locked while "' || v_loan.item_title || '" is overdue. Return the item to unlock your account.',
        'loan',
        v_loan.id
      where not exists (
        select 1 from public.notifications n
        where n.user_id = v_loan.borrower_id and n.ref_id = v_loan.id and n.type = 'reminder_overdue'
      );
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;
    end if;

    if now() >= v_loan.due_at + make_interval(hours => v_over_2_h) then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      select
        v_loan.borrower_id,
        'reminder_overdue_3d',
        'Overdue +3 days: urgent return needed',
        '"' || v_loan.item_title || '" is more than 3 days overdue. Return it promptly or contact the lender via chat.',
        'loan',
        v_loan.id
      where not exists (
        select 1 from public.notifications n
        where n.user_id = v_loan.borrower_id and n.ref_id = v_loan.id and n.type = 'reminder_overdue_3d'
      );
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;
    end if;

    if now() >= v_loan.due_at + make_interval(days => v_flag_days)
       and v_loan.admin_flagged_overdue_at is null then
      update public.loans
      set admin_flagged_overdue_at = now(),
          updated_at = now()
      where id = v_loan.id;

      perform public.log_event(
        v_loan.id,
        'overdue_flagged_admin',
        v_loan.status,
        v_loan.status,
        null,
        'system',
        jsonb_build_object('days_overdue', v_flag_days)
      );

      for v_admin in
        select id from public.profiles
        where is_admin = true and deleted_at is null
      loop
        insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
        values (
          v_admin.id,
          'admin_overdue_flag',
          'Overdue +7d review needed',
          'Loan "' || v_loan.item_title || '" has been overdue for ' || v_flag_days::text || '+ days.',
          'loan',
          v_loan.id
        );
      end loop;
      v_created := v_created + 1;
    end if;
  end loop;

  return v_created;
end;
$$;
