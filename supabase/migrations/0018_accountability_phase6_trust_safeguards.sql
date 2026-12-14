-- ============================================================================
-- PU Padosi - Accountability Layer Phase 6: Trust Visibility, Sanction Ladder,
--             Anti-Abuse (Same-Pair Cap, Self-Lend Block, Rate Limits)
-- Safe additive migration: preserves all existing Phase 1-8 & 1-5 features.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Listing Minimum Borrower Tier & Self-Lend DB Constraint
-- ----------------------------------------------------------------------------
alter table public.listings
  add column if not exists min_borrower_tier text not null default 'New'
    check (min_borrower_tier in ('New', 'Regular', 'Trusted'));

do $$
begin
  alter table public.loans
    add constraint loans_distinct_parties check (lender_id <> borrower_id);
exception
  when duplicate_object then null;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Public Reliability Tier Helpers & Safe View / RPC (Zero PII / Disputes)
-- ----------------------------------------------------------------------------
create or replace function public.compute_user_trust_tier(
  p_completed_loans integer,
  p_on_time_pct integer
)
returns text
language sql
immutable
as $$
  select case
    when coalesce(p_completed_loans, 0) >= 5 and coalesce(p_on_time_pct, 0) >= 90 then 'Trusted'
    when coalesce(p_completed_loans, 0) >= 2 and coalesce(p_on_time_pct, 0) >= 75 then 'Regular'
    else 'New'
  end;
$$;

create or replace function public.trust_tier_rank(
  p_tier text
)
returns integer
language sql
immutable
as $$
  select case p_tier
    when 'Trusted' then 3
    when 'Regular' then 2
    else 1
  end;
$$;

grant execute on function public.compute_user_trust_tier(integer, integer) to authenticated;
grant execute on function public.trust_tier_rank(text) to authenticated;

create or replace function public.get_public_trust_stats(
  p_user_ids uuid[]
)
returns table (
  user_id uuid,
  completed_loans integer,
  on_time_returns integer,
  on_time_pct integer,
  current_streak integer,
  trust_tier text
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
  with target_users as (
    select distinct pp.id as uid
    from public.public_profiles pp
    where pp.id = any(coalesce(p_user_ids, '{}'::uuid[]))
  ),
  agg as (
    select
      tu.uid,
      count(l.id)::integer as completed_cnt,
      count(l.id) filter (
        where l.borrower_id = tu.uid
          and l.returned_at is not null
          and l.returned_at <= l.due_at
      )::integer as on_time_cnt,
      count(l.id) filter (where l.borrower_id = tu.uid)::integer as borrow_completed_cnt
    from target_users tu
    left join public.loans l
      on (l.lender_id = tu.uid or l.borrower_id = tu.uid)
     and l.status = 'returned'
    group by tu.uid
  )
  select
    a.uid as user_id,
    a.completed_cnt as completed_loans,
    a.on_time_cnt as on_time_returns,
    case
      when a.borrow_completed_cnt = 0 then 100
      else round((a.on_time_cnt::numeric / a.borrow_completed_cnt::numeric) * 100)::integer
    end as on_time_pct,
    public.compute_on_time_streak(a.uid) as current_streak,
    public.compute_user_trust_tier(
      a.completed_cnt,
      case
        when a.borrow_completed_cnt = 0 then 100
        else round((a.on_time_cnt::numeric / a.borrow_completed_cnt::numeric) * 100)::integer
      end
    ) as trust_tier
  from agg a;
end;
$$;

grant execute on function public.get_public_trust_stats(uuid[]) to authenticated;

create or replace view public.public_trust_stats
with (security_invoker = true) as
select
  pp.id as user_id,
  (
    select count(*)::integer
    from public.loans l
    where (l.lender_id = pp.id or l.borrower_id = pp.id)
      and l.status = 'returned'
  ) as completed_loans,
  (
    select count(*)::integer
    from public.loans l
    where l.borrower_id = pp.id
      and l.status = 'returned'
      and l.returned_at is not null
      and l.returned_at <= l.due_at
  ) as on_time_returns,
  public.compute_on_time_streak(pp.id) as current_streak
from public.public_profiles pp;

grant select on public.public_trust_stats to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Same-Pair Positive Karma Cap (2 Loans / 30 Days) in Return Trigger
-- ----------------------------------------------------------------------------
create or replace function public.handle_loan_returned_karma()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lends_completed integer;
  v_lender_disputes integer;
  v_is_on_time boolean;
  v_late_penalty integer := public.get_policy_int('karma_late_return', -5);
  v_cap_count integer := public.get_policy_int('same_pair_karma_cap_count', 2);
  v_cap_days integer := public.get_policy_int('same_pair_karma_cap_days', 30);
  v_pair_prior_awards integer := 0;
begin
  if new.status <> 'returned' or old.status not in ('handed_over', 'overdue') then
    return new;
  end if;

  -- Prevent Karma farming between the exact same pair of students in rolling window
  select count(distinct l.id)::integer
  into v_pair_prior_awards
  from public.loans l
  join public.karma_ledger k
    on k.ref_id = l.id
   and k.ref_type = 'loan'
   and k.reason_code in ('completed_lend', 'on_time_return')
   and k.delta > 0
  where l.id <> new.id
    and l.status = 'returned'
    and l.returned_at >= now() - make_interval(days => v_cap_days)
    and (
      (l.lender_id = new.lender_id and l.borrower_id = new.borrower_id)
      or (l.lender_id = new.borrower_id and l.borrower_id = new.lender_id)
    );

  if v_pair_prior_awards < v_cap_count then
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      new.lender_id,
      10,
      'completed_lend',
      'Completed lend of "' || new.item_title || '".',
      'loan',
      new.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;
  end if;

  v_is_on_time := (coalesce(new.returned_at, now()) <= new.due_at);

  if v_is_on_time then
    if v_pair_prior_awards < v_cap_count then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        new.borrower_id,
        5,
        'on_time_return',
        'Returned "' || new.item_title || '" on time.',
        'loan',
        new.id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;
  elsif v_late_penalty < 0 then
    -- Late return penalty ALWAYS applies regardless of same-pair cap
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      new.borrower_id,
      v_late_penalty,
      'late_return',
      'Late return of "' || new.item_title || '" (' || v_late_penalty::text || ' Karma).',
      'loan',
      new.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;
  end if;

  if not exists (
    select 1
    from public.loans
    where borrower_id = new.borrower_id
      and id <> new.id
      and status = 'overdue'
  ) then
    update public.sanctions
    set lifted_at = now(),
        lift_reason = 'All overdue items returned.'
    where user_id = new.borrower_id
      and source_type = 'system'
      and sanction_type = 'borrow_lock'
      and lifted_at is null;
  end if;

  select count(*)::integer
  into v_lends_completed
  from public.loans
  where lender_id = new.lender_id
    and status = 'returned';

  if v_lends_completed >= 1 then
    insert into public.user_badges (user_id, badge_code)
    values (new.lender_id, 'first_lend')
    on conflict (user_id, badge_code) do nothing;
  end if;

  if v_lends_completed >= 5 then
    select count(*)::integer
    into v_lender_disputes
    from public.loans
    where lender_id = new.lender_id
      and dispute_reason is not null;

    if v_lender_disputes = 0 then
      insert into public.user_badges (user_id, badge_code)
      values (new.lender_id, 'trusted_lender')
      on conflict (user_id, badge_code) do nothing;
    end if;
  end if;

  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Fix confirm_handover_qr return path (trigger handles return Karma)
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

-- ----------------------------------------------------------------------------
-- 5. Enforce min_borrower_tier + Rate Limits on Requests, Disputes, Appeals
-- ----------------------------------------------------------------------------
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
  v_recent_requests integer := 0;
  v_borrower_tier text := 'New';
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_due_at <= now() then
    raise exception 'Return time must be in the future.' using errcode = 'check_violation';
  end if;

  select count(*)::integer into v_recent_requests
  from public.loans
  where borrower_id = v_uid
    and created_at >= now() - interval '1 hour';

  if v_recent_requests >= 10 then
    raise exception 'Too many borrow requests sent in the last hour. Please wait before requesting another item.'
      using errcode = 'check_violation';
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

  if v_listing.min_borrower_tier in ('Regular', 'Trusted') then
    select coalesce(s.trust_tier, 'New') into v_borrower_tier
    from public.get_public_trust_stats(array[v_uid]) s;

    if public.trust_tier_rank(v_borrower_tier) < public.trust_tier_rank(v_listing.min_borrower_tier) then
      raise exception 'Owner requires % borrower trust tier or higher for this item (your current tier: %).',
        v_listing.min_borrower_tier, v_borrower_tier
        using errcode = 'check_violation';
    end if;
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

create or replace function public.open_loan_dispute(
  p_loan_id uuid,
  p_category text,
  p_description text,
  p_photo_paths text[] default '{}'
)
returns public.loan_disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_prev_status text;
  v_against_user uuid;
  v_clean_desc text := btrim(coalesce(p_description, ''));
  v_paths text[] := coalesce(p_photo_paths, '{}'::text[]);
  v_path text;
  v_window_hours integer := public.get_policy_int('dispute_window_after_return_hours', 48);
  v_resp_hours integer := public.get_policy_int('dispute_response_window_hours', 48);
  v_sla_hours integer := public.get_policy_int('dispute_admin_sla_hours', 48);
  v_recent_disputes integer := 0;
  v_dispute public.loan_disputes;
  v_admin record;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  select count(*)::integer into v_recent_disputes
  from public.loan_disputes
  where opened_by = v_uid
    and created_at >= now() - interval '24 hours';

  if v_recent_disputes >= 5 then
    raise exception 'Daily dispute submission limit reached (5 per 24 hours). Contact campus admins if urgent.'
      using errcode = 'check_violation';
  end if;

  if p_category not in (
    'damage', 'loss', 'missing_accessory', 'not_received', 'not_as_described', 'asked_for_money', 'other'
  ) then
    raise exception 'Invalid dispute category.' using errcode = 'check_violation';
  end if;

  if char_length(v_clean_desc) < 5 or char_length(v_clean_desc) > 2000 then
    raise exception 'Dispute description must be between 5 and 2000 characters.' using errcode = 'check_violation';
  end if;

  if cardinality(v_paths) > 4 then
    raise exception 'Upload up to 4 dispute evidence photos.' using errcode = 'check_violation';
  end if;

  foreach v_path in array v_paths loop
    if not public.is_valid_dispute_photo_path(p_loan_id, v_path) then
      raise exception 'Invalid dispute evidence photo path.' using errcode = 'check_violation';
    end if;
  end loop;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid <> v_loan.lender_id and v_uid <> v_loan.borrower_id then
    raise exception 'Only loan participants can open a dispute.' using errcode = 'insufficient_privilege';
  end if;

  v_against_user := case when v_uid = v_loan.lender_id then v_loan.borrower_id else v_loan.lender_id end;
  v_prev_status := v_loan.status;

  if v_loan.status in ('handed_over', 'overdue') then
    null;
  elsif v_loan.status = 'returned' then
    if v_loan.returned_at is null or now() > v_loan.returned_at + make_interval(hours => v_window_hours) then
      raise exception 'Post-return dispute window (% hours) has closed.', v_window_hours
        using errcode = 'check_violation';
    end if;
    if v_loan.listing_id is not null and exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'Cannot open a dispute on this item because it is currently in another active loan.'
        using errcode = 'check_violation';
    end if;
  else
    raise exception 'Disputes can only be opened on handed_over, overdue, or recently returned loans.'
      using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.loan_disputes
    where loan_id = p_loan_id and status in ('open', 'awaiting_admin', 'appealed')
  ) then
    raise exception 'An active dispute already exists for this loan.' using errcode = 'check_violation';
  end if;

  if v_loan.listing_id is not null then
    perform 1 from public.listings where id = v_loan.listing_id for update;
    update public.listings
    set is_available = false,
        is_frozen_dispute = true,
        updated_at = now()
    where id = v_loan.listing_id;
  end if;

  update public.loans
  set status = 'disputed',
      dispute_reason = '[' || p_category || '] ' || v_clean_desc,
      updated_at = now()
  where id = p_loan_id;

  insert into public.loan_disputes (
    loan_id, opened_by, against_user_id, category, description,
    opener_photo_paths, response_deadline, sla_deadline, status
  )
  values (
    p_loan_id, v_uid, v_against_user, p_category, v_clean_desc,
    v_paths, now() + make_interval(hours => v_resp_hours), now() + make_interval(hours => v_sla_hours), 'open'
  )
  returning * into v_dispute;

  perform public.log_event(
    p_loan_id,
    'dispute_opened',
    v_prev_status,
    'disputed',
    v_uid,
    case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end,
    jsonb_build_object(
      'dispute_id', v_dispute.id,
      'category', p_category,
      'photo_count', cardinality(v_paths),
      'response_deadline', v_dispute.response_deadline
    )
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_against_user,
    'dispute_opened',
    'Dispute opened — ' || v_resp_hours::text || 'h to respond',
    'A "' || replace(p_category, '_', ' ') || '" dispute was opened on "' || v_loan.item_title || '". Submit your response & photo evidence within ' || v_resp_hours::text || ' hours.',
    'loan',
    p_loan_id
  );

  for v_admin in
    select id from public.profiles
    where role = 'admin'
      and deleted_at is null
      and is_suspended = false
      and id not in (v_loan.lender_id, v_loan.borrower_id)
  loop
    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_admin.id,
      'admin_dispute_opened',
      'New dispute needs review (SLA ' || v_sla_hours::text || 'h)',
      'Dispute "' || replace(p_category, '_', ' ') || '" opened on "' || v_loan.item_title || '".',
      'loan',
      p_loan_id
    );
  end loop;

  return v_dispute;
end;
$$;

create or replace function public.appeal_dispute_decision(
  p_dispute_id uuid,
  p_appeal_reason text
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
  v_clean_reason text := btrim(coalesce(p_appeal_reason, ''));
  v_max_appeals integer := public.get_policy_int('max_appeals_per_decision', 1);
  v_sla_hours integer := public.get_policy_int('dispute_admin_sla_hours', 48);
  v_recent_appeals integer := 0;
  v_admin record;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  select count(*)::integer into v_recent_appeals
  from public.loan_disputes
  where appealed_by = v_uid
    and appealed_at >= now() - interval '24 hours';

  if v_recent_appeals >= 5 then
    raise exception 'Daily appeal submission limit reached (5 per 24 hours).' using errcode = 'check_violation';
  end if;

  if char_length(v_clean_reason) < 5 or char_length(v_clean_reason) > 2000 then
    raise exception 'Appeal reason must be between 5 and 2000 characters.' using errcode = 'check_violation';
  end if;

  select * into v_dispute
  from public.loan_disputes
  where id = p_dispute_id
  for update;

  if not found then
    raise exception 'Dispute not found.' using errcode = 'no_data_found';
  end if;

  if v_uid not in (v_dispute.opened_by, v_dispute.against_user_id) then
    raise exception 'Only dispute participants can submit an appeal.' using errcode = 'insufficient_privilege';
  end if;

  if v_dispute.status <> 'decided' then
    raise exception 'Appeals can only be filed after an initial decision.' using errcode = 'check_violation';
  end if;

  if v_dispute.appeal_count >= v_max_appeals then
    raise exception 'Maximum appeals (%/% used) reached for this decision.', v_dispute.appeal_count, v_max_appeals
      using errcode = 'check_violation';
  end if;

  select * into v_loan from public.loans where id = v_dispute.loan_id;

  update public.loan_disputes
  set status = 'appealed',
      appeal_count = appeal_count + 1,
      appealed_by = v_uid,
      appeal_reason = v_clean_reason,
      appealed_at = now(),
      sla_deadline = now() + make_interval(hours => v_sla_hours),
      evidence_purge_after = null,
      updated_at = now()
  where id = p_dispute_id
  returning * into v_dispute;

  perform public.log_event(
    v_dispute.loan_id,
    'dispute_appealed',
    'returned',
    'returned',
    v_uid,
    case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end,
    jsonb_build_object('dispute_id', v_dispute.id, 'reason', v_clean_reason)
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end,
    'dispute_appealed',
    'Dispute decision appealed',
    'An appeal was requested for "' || coalesce(v_loan.item_title, 'item') || '". A different admin will review.',
    'loan',
    v_dispute.loan_id
  );

  for v_admin in
    select id from public.profiles
    where role = 'admin'
      and deleted_at is null
      and is_suspended = false
      and id is distinct from v_dispute.decided_by
      and id not in (v_loan.lender_id, v_loan.borrower_id)
  loop
    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_admin.id,
      'admin_dispute_appealed',
      'Appeal awaiting review (different admin)',
      'Appeal submitted on "' || coalesce(v_loan.item_title, 'item') || '". Requires review by an admin other than original decider.',
      'loan',
      v_dispute.loan_id
    );
  end loop;

  return v_dispute;
end;
$$;
