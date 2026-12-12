-- ============================================================================
-- PU Padosi - Accountability Layer Phase 2: Handover Reliability
-- Features:
--   1. Optional listing accessories checklist + loan snapshot + angle tracking
--   2. "I'm here" meetup check-ins (loan_checkins) + idempotent no-show penalty
--   3. Penalty-free cancellation notice window (policy_config driven)
--   4. Lender-attested pickup fallback (24h borrower confirm/dispute + auto-confirm)
--   5. Strict pickup lock preventing cancelled or double-booked loans
-- Safe additive migration: QR handover stays the primary default path.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Listings Accessories + Loans Snapshot / Cancellation Context + Handovers Metadata
-- ----------------------------------------------------------------------------
alter table public.listings
  add column if not exists accessories jsonb not null default '[]'::jsonb;

alter table public.listings
  drop constraint if exists listings_accessories_array_check;

alter table public.listings
  add constraint listings_accessories_array_check check (
    jsonb_typeof(accessories) = 'array'
    and jsonb_array_length(accessories) <= 12
  );

alter table public.loans
  add column if not exists accessories_snapshot jsonb not null default '[]'::jsonb,
  add column if not exists cancelled_by uuid references public.profiles(id) on delete set null,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancellation_reason text;

-- Backfill accessories_snapshot on existing loans idempotently
update public.loans l
set accessories_snapshot = coalesce(li.accessories, '[]'::jsonb)
from public.listings li
where l.listing_id = li.id
  and l.accessories_snapshot = '[]'::jsonb
  and coalesce(jsonb_array_length(li.accessories), 0) > 0;

alter table public.handovers
  add column if not exists method text not null default 'qr',
  add column if not exists attested_at timestamptz,
  add column if not exists confirm_deadline timestamptz,
  add column if not exists confirmed_by text,
  add column if not exists lender_checklist jsonb not null default '[]'::jsonb,
  add column if not exists borrower_checklist jsonb not null default '[]'::jsonb,
  add column if not exists lender_photo_angles text[] not null default '{}',
  add column if not exists borrower_photo_angles text[] not null default '{}';

alter table public.handovers
  drop constraint if exists handovers_method_check;

alter table public.handovers
  add constraint handovers_method_check
  check (method in ('qr', 'lender_attested'));

alter table public.handovers
  drop constraint if exists handovers_confirmed_by_check;

alter table public.handovers
  add constraint handovers_confirmed_by_check
  check (confirmed_by is null or confirmed_by in ('qr', 'borrower_tap', 'auto_cron'));

-- Helper to verify borrower/lender confirmed every snapshot accessory
create or replace function public.checklist_covers_snapshot(
  p_snapshot jsonb,
  p_confirmed jsonb
)
returns boolean
language plpgsql
immutable
as $$
declare
  v_item text;
begin
  if p_snapshot is null or jsonb_typeof(p_snapshot) <> 'array' or jsonb_array_length(p_snapshot) = 0 then
    return true;
  end if;

  if p_confirmed is null or jsonb_typeof(p_confirmed) <> 'array' then
    return false;
  end if;

  for v_item in
    select jsonb_array_elements_text(p_snapshot)
  loop
    if not exists (
      select 1
      from jsonb_array_elements_text(p_confirmed) c
      where lower(btrim(c)) = lower(btrim(v_item))
    ) then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Meetup Check-Ins ("I'm here") Table + RLS
-- ----------------------------------------------------------------------------
create table if not exists public.loan_checkins (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete cascade,
  phase text not null check (phase in ('pickup', 'return')),
  user_id uuid not null references public.profiles(id) on delete cascade,
  meetup_point_id uuid references public.meetup_points(id) on delete set null,
  checked_in_at timestamptz not null default now(),
  unique (loan_id, phase, user_id)
);

create index if not exists idx_loan_checkins_loan_phase
  on public.loan_checkins(loan_id, phase);

create index if not exists idx_loan_checkins_user_id
  on public.loan_checkins(user_id);

alter table public.loan_checkins enable row level security;

drop policy if exists "Loan participants or admins read checkins" on public.loan_checkins;
create policy "Loan participants or admins read checkins"
  on public.loan_checkins for select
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

-- Direct client INSERT/UPDATE/DELETE disallowed; use check_in_at_meetup RPC.

create or replace function public.check_in_at_meetup(
  p_loan_id uuid,
  p_phase text default 'pickup'
)
returns public.loan_checkins
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_checkin public.loan_checkins;
  v_other uuid;
  v_role text;
  v_inserted boolean := false;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase not in ('pickup', 'return') then
    raise exception 'Invalid handover phase.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid <> v_loan.lender_id and v_uid <> v_loan.borrower_id then
    raise exception 'Only loan participants may check in at the meetup point.' using errcode = 'insufficient_privilege';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Check-in blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase = 'pickup' and v_loan.status <> 'accepted' then
    raise exception 'Pickup check-in is only available when the loan is accepted.' using errcode = 'check_violation';
  end if;

  if p_phase = 'return' and v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Return check-in is only available for an active handover.' using errcode = 'check_violation';
  end if;

  v_role := case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end;
  v_other := case when v_uid = v_loan.lender_id then v_loan.borrower_id else v_loan.lender_id end;

  insert into public.loan_checkins (loan_id, phase, user_id, meetup_point_id)
  values (p_loan_id, p_phase, v_uid, v_loan.meetup_point_id)
  on conflict (loan_id, phase, user_id) do nothing
  returning * into v_checkin;

  if found then
    v_inserted := true;
  else
    select * into v_checkin
    from public.loan_checkins
    where loan_id = p_loan_id and phase = p_phase and user_id = v_uid;
  end if;

  if v_inserted then
    perform public.log_event(
      p_loan_id,
      p_phase || '_checkin',
      v_loan.status,
      v_loan.status,
      v_uid,
      v_role,
      jsonb_build_object('meetup_point_id', v_loan.meetup_point_id)
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_other,
      'meetup_checkin',
      'Padosi arrived at meetup point',
      'Your campus Padosi tapped "I''m here" for "' || v_loan.item_title || '" (' || p_phase || ').',
      'loan',
      v_loan.id
    );
  end if;

  return v_checkin;
end;
$$;

grant execute on function public.check_in_at_meetup(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. No-Show Reporting RPC (Idempotent, Race-Safe, Configurable Grace & Penalty)
-- ----------------------------------------------------------------------------
create or replace function public.report_handover_no_show(
  p_loan_id uuid,
  p_phase text default 'pickup'
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_my_checkin public.loan_checkins;
  v_absent_id uuid;
  v_reporter_role text;
  v_grace_mins integer := public.get_policy_int('pickup_checkin_grace_minutes', 30);
  v_penalty integer := public.get_policy_int('karma_no_show', -5);
  v_reason_code text;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase not in ('pickup', 'return') then
    raise exception 'Invalid handover phase.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid <> v_loan.lender_id and v_uid <> v_loan.borrower_id then
    raise exception 'Only loan participants may report a meetup no-show.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase = 'pickup' and v_loan.status <> 'accepted' then
    raise exception 'Pickup no-show can only be reported on an accepted loan before handover.' using errcode = 'check_violation';
  end if;

  if p_phase = 'return' and v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Return no-show can only be reported during an active loan.' using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.handovers
    where loan_id = p_loan_id and phase = p_phase and confirmed_at is not null
  ) then
    raise exception 'This handover phase is already confirmed.' using errcode = 'check_violation';
  end if;

  v_reporter_role := case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end;
  v_absent_id := case when v_uid = v_loan.lender_id then v_loan.borrower_id else v_loan.lender_id end;

  select * into v_my_checkin
  from public.loan_checkins
  where loan_id = p_loan_id and phase = p_phase and user_id = v_uid
  for update;

  if not found then
    raise exception 'Tap "I''m here" at the meetup point first before reporting a no-show.'
      using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.loan_checkins
    where loan_id = p_loan_id and phase = p_phase and user_id = v_absent_id
  ) then
    raise exception 'Both participants already checked in; proceed with QR handover or open a dispute.'
      using errcode = 'check_violation';
  end if;

  if now() < v_my_checkin.checked_in_at + make_interval(mins => v_grace_mins) then
    raise exception 'Please wait at least % minutes after checking in before reporting a no-show.', v_grace_mins
      using errcode = 'check_violation';
  end if;

  v_reason_code := case when p_phase = 'pickup' then 'no_show' else 'no_show_return' end;

  if p_phase = 'pickup' then
    update public.loans
    set status = 'cancelled',
        cancelled_by = v_absent_id,
        cancelled_at = now(),
        cancellation_reason = 'Meetup no-show reported after grace window',
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null and not exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      update public.listings set is_available = true, updated_at = now() where id = v_loan.listing_id;
    end if;
  end if;

  perform public.log_event(
    p_loan_id,
    p_phase || '_no_show',
    case when p_phase = 'pickup' then 'accepted' else v_loan.status end,
    v_loan.status,
    v_uid,
    v_reporter_role,
    jsonb_build_object(
      'absent_user_id', v_absent_id,
      'checked_in_at', v_my_checkin.checked_in_at,
      'grace_minutes', v_grace_mins,
      'karma_penalty', v_penalty
    )
  );

  if v_penalty < 0 then
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      v_absent_id,
      v_penalty,
      v_reason_code,
      'Missed campus meetup (' || p_phase || ') for "' || v_loan.item_title || '" after peer waited.',
      'loan',
      v_loan.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;

    if found then
      insert into public.sanctions (
        user_id,
        sanction_type,
        reason,
        source_type,
        loan_id,
        is_appealable
      )
      values (
        v_absent_id,
        'karma_penalty',
        'Meetup no-show on "' || v_loan.item_title || '" (' || p_phase || ').',
        'system',
        v_loan.id,
        true
      );
    end if;
  end if;

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_absent_id,
    'no_show_recorded',
    'Missed meetup recorded',
    'A ' || p_phase || ' no-show was recorded for "' || v_loan.item_title || '" (' || v_penalty::text || ' Karma).',
    'loan',
    v_loan.id
  );

  return v_loan;
end;
$$;

grant execute on function public.report_handover_no_show(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Upgrade Loan Creation & Offer Acceptance to Snapshot Listing Accessories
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

  insert into public.loans (
    listing_id,
    lender_id,
    borrower_id,
    item_title,
    estimated_value_inr,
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
  v_loan public.loans;
  v_est_value integer;
  v_accessories jsonb := '[]'::jsonb;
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
    perform 1 from public.listings where id = v_offer.listing_id for update;
    if exists (
      select 1 from public.loans
      where listing_id = v_offer.listing_id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'The linked item is already in an active loan.' using errcode = 'check_violation';
    end if;

    select estimated_value_inr, coalesce(accessories, '[]'::jsonb)
    into v_est_value, v_accessories
    from public.listings
    where id = v_offer.listing_id;
  end if;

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
-- 5. Upgrade transition_loan_status (Block check + Cancellation Notice Window)
-- ----------------------------------------------------------------------------
create or replace function public.transition_loan_status(
  p_loan_id uuid,
  p_next_status text,
  p_reason text default null
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.is_admin();
  v_loan public.loans;
  v_notify_user uuid;
  v_notify_title text;
  v_notify_body text;
  v_other_user uuid;
  v_peer_checked_in boolean := false;
  v_notice_hours integer := public.get_policy_int('cancellation_notice_hours', 2);
  v_no_show_penalty integer := public.get_policy_int('karma_no_show', -5);
  v_is_late_cancel boolean := false;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if not v_is_admin and v_uid <> v_loan.lender_id and v_uid <> v_loan.borrower_id then
    raise exception 'Only loan participants or admins can update this loan.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status = 'requested' and p_next_status = 'accepted' then
    if v_uid <> v_loan.lender_id and not v_is_admin then
      raise exception 'Only the lender can accept a borrow request.' using errcode = 'insufficient_privilege';
    end if;
    if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
      raise exception 'Cannot accept loan because one participant blocked the other.' using errcode = 'insufficient_privilege';
    end if;
    if v_loan.listing_id is not null then
      perform 1 from public.listings where id = v_loan.listing_id for update;
      if exists (
        select 1 from public.loans
        where listing_id = v_loan.listing_id
          and id <> v_loan.id
          and status in ('accepted', 'handed_over', 'overdue', 'disputed')
      ) then
        raise exception 'This item already has another active loan.' using errcode = 'check_violation';
      end if;
    end if;

    update public.loans
    set status = 'accepted', accepted_at = now(), updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null then
      update public.listings set is_available = false, updated_at = now() where id = v_loan.listing_id;
    end if;

    v_notify_user := v_loan.borrower_id;
    v_notify_title := 'Request accepted!';
    v_notify_body := 'Your request for "' || v_loan.item_title || '" was accepted. Ready for QR pickup.';

  elsif v_loan.status = 'requested' and p_next_status = 'rejected' then
    if v_uid <> v_loan.lender_id and not v_is_admin then
      raise exception 'Only the lender can reject a borrow request.' using errcode = 'insufficient_privilege';
    end if;
    update public.loans
    set status = 'rejected', updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    v_notify_user := v_loan.borrower_id;
    v_notify_title := 'Request declined';
    v_notify_body := 'The request for "' || v_loan.item_title || '" was declined.';

  elsif v_loan.status in ('requested', 'accepted') and p_next_status = 'cancelled' then
    if v_loan.status = 'requested' and v_uid <> v_loan.borrower_id and not v_is_admin then
      raise exception 'Only the borrower can cancel a pending request.' using errcode = 'insufficient_privilege';
    end if;

    if v_loan.status = 'accepted' and not v_is_admin then
      v_other_user := case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end;
      select exists (
        select 1
        from public.loan_checkins
        where loan_id = p_loan_id
          and phase = 'pickup'
          and user_id = v_other_user
      ) into v_peer_checked_in;

      -- Penalty-free when cancelling before peer checked in and with >= notice_hours (or <=15 min after accepting)
      v_is_late_cancel := v_peer_checked_in or (
        v_notice_hours > 0
        and now() - coalesce(v_loan.accepted_at, v_loan.created_at) > interval '15 minutes'
        and (v_loan.due_at - now()) < make_interval(hours => v_notice_hours)
      );
    end if;

    update public.loans
    set status = 'cancelled',
        cancelled_by = v_uid,
        cancelled_at = now(),
        cancellation_reason = nullif(btrim(coalesce(p_reason, '')), ''),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null and not exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      update public.listings set is_available = true, updated_at = now() where id = v_loan.listing_id;
    end if;

    if v_is_late_cancel and v_no_show_penalty < 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_uid,
        v_no_show_penalty,
        'no_show',
        'Last-minute cancellation without ' || v_notice_hours::text || 'h notice / after peer arrived on "' || v_loan.item_title || '".',
        'loan',
        v_loan.id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;

      if found then
        insert into public.sanctions (user_id, sanction_type, reason, source_type, loan_id, is_appealable)
        values (
          v_uid,
          'karma_penalty',
          'Late cancellation without notice / after peer checked in on "' || v_loan.item_title || '".',
          'system',
          v_loan.id,
          true
        );
      end if;

      perform public.log_event(
        v_loan.id,
        'late_cancellation_penalty',
        'accepted',
        'cancelled',
        v_uid,
        case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end,
        jsonb_build_object(
          'peer_checked_in', v_peer_checked_in,
          'notice_hours', v_notice_hours,
          'karma_penalty', v_no_show_penalty
        )
      );
    end if;

    v_notify_user := case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end;
    v_notify_title := 'Loan cancelled';
    v_notify_body := 'The loan for "' || v_loan.item_title || '" was cancelled before pickup.';

  elsif v_loan.status in ('handed_over', 'overdue') and p_next_status = 'disputed' then
    update public.loans
    set status = 'disputed',
        dispute_reason = nullif(btrim(coalesce(p_reason, '')), ''),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    v_notify_user := case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end;
    v_notify_title := 'Loan marked disputed';
    v_notify_body := 'An issue was raised on "' || v_loan.item_title || '". Admins can review it.';

  elsif v_loan.status = 'disputed' and p_next_status = 'returned' and v_is_admin then
    update public.loans
    set status = 'returned',
        returned_at = coalesce(returned_at, now()),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null then
      update public.listings set is_available = true, updated_at = now() where id = v_loan.listing_id;
    end if;

    v_notify_user := v_loan.borrower_id;
    v_notify_title := 'Dispute resolved';
    v_notify_body := 'An admin closed the dispute for "' || v_loan.item_title || '".';

  else
    raise exception 'Invalid loan state transition from "%" to "%".', v_loan.status, p_next_status
      using errcode = 'check_violation';
  end if;

  if v_notify_user is not null then
    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (v_notify_user, 'loan_' || p_next_status, v_notify_title, v_notify_body, 'loan', v_loan.id);
  end if;

  return v_loan;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Hardened Primary QR Flow + Checklist & Photo Angles + Double-Book Guard
-- ----------------------------------------------------------------------------
drop function if exists public.save_handover_photo(uuid, text, text);

create or replace function public.save_handover_photo(
  p_loan_id uuid,
  p_phase text,
  p_photo_path text,
  p_checklist jsonb default '[]'::jsonb,
  p_photo_angles text[] default array['overview', 'detail']::text[]
)
returns public.handovers
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_handover public.handovers;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase not in ('pickup', 'return') then
    raise exception 'Invalid handover phase.' using errcode = 'check_violation';
  end if;

  if not public.is_valid_handover_photo_path(p_loan_id, p_phase, p_photo_path) then
    raise exception 'Invalid handover photo storage path.' using errcode = 'check_violation';
  end if;

  select * into v_loan from public.loans where id = p_loan_id for update;
  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid <> v_loan.lender_id and v_uid <> v_loan.borrower_id then
    raise exception 'Only loan participants may attach handover photos.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase = 'pickup' and v_loan.status <> 'accepted' then
    raise exception 'Pickup condition evidence can only be uploaded for accepted loans.' using errcode = 'check_violation';
  end if;

  if p_phase = 'return' and v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Return condition evidence requires an active loan.' using errcode = 'check_violation';
  end if;

  if coalesce(array_length(p_photo_angles, 1), 0) < 1 then
    raise exception 'Confirm at least one required photo angle.' using errcode = 'check_violation';
  end if;

  if not public.checklist_covers_snapshot(v_loan.accessories_snapshot, p_checklist) then
    raise exception 'Confirm every listed accessory in the checklist before saving handover evidence.'
      using errcode = 'check_violation';
  end if;

  insert into public.handovers (loan_id, phase)
  values (p_loan_id, p_phase)
  on conflict (loan_id, phase) do nothing;

  select * into v_handover
  from public.handovers
  where loan_id = p_loan_id and phase = p_phase
  for update;

  if v_handover.confirmed_at is not null then
    raise exception 'Confirmed handover evidence cannot be overwritten.' using errcode = 'insufficient_privilege';
  end if;

  if v_uid = v_loan.lender_id then
    update public.handovers
    set lender_photo_path = p_photo_path,
        lender_photo_at = now(),
        lender_checklist = coalesce(p_checklist, '[]'::jsonb),
        lender_photo_angles = p_photo_angles
    where id = v_handover.id
    returning * into v_handover;
  else
    update public.handovers
    set borrower_photo_path = p_photo_path,
        borrower_photo_at = now(),
        borrower_checklist = coalesce(p_checklist, '[]'::jsonb),
        borrower_photo_angles = p_photo_angles
    where id = v_handover.id
    returning * into v_handover;
  end if;

  return v_handover;
end;
$$;

grant execute on function public.save_handover_photo(uuid, text, text, jsonb, text[]) to authenticated;

create or replace function public.issue_handover_qr(
  p_loan_id uuid,
  p_phase text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_handover public.handovers;
  v_secret text;
  v_nonce text;
  v_exp_ts timestamptz;
  v_exp_epoch bigint;
  v_payload_str text;
  v_sig text;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase not in ('pickup', 'return') then
    raise exception 'Invalid handover phase.' using errcode = 'check_violation';
  end if;

  select * into v_loan from public.loans where id = p_loan_id for update;
  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.lender_id <> v_uid then
    raise exception 'Only the lender can display the handover QR code.' using errcode = 'insufficient_privilege';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Handover blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase = 'pickup' then
    if v_loan.status <> 'accepted' then
      raise exception 'Pickup QR requires loan status to be accepted.' using errcode = 'check_violation';
    end if;
    if v_loan.listing_id is not null then
      perform 1 from public.listings where id = v_loan.listing_id for update;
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
    raise exception 'Return QR requires loan status to be handed_over or overdue.' using errcode = 'check_violation';
  end if;

  select * into v_handover
  from public.handovers
  where loan_id = p_loan_id and phase = p_phase;

  if not found or v_handover.lender_photo_path is null then
    raise exception 'Upload your condition photo before generating the handover QR.' using errcode = 'check_violation';
  end if;

  select value into v_secret from private.app_secrets where key = 'qr_hmac_secret';
  v_nonce := encode(gen_random_bytes(16), 'hex');
  v_exp_ts := now() + interval '2 minutes';
  v_exp_epoch := extract(epoch from v_exp_ts)::bigint;

  update public.handover_tokens
  set used_at = now()
  where loan_id = p_loan_id and phase = p_phase and used_at is null;

  insert into public.handover_tokens (loan_id, phase, nonce_hash, issued_by, expires_at)
  values (
    p_loan_id,
    p_phase,
    encode(digest(v_nonce, 'sha256'), 'hex'),
    v_uid,
    v_exp_ts
  );

  v_payload_str := p_loan_id::text || ':' || p_phase || ':' || v_nonce || ':' || v_exp_epoch::text;
  v_sig := encode(hmac(v_payload_str::bytea, v_secret::bytea, 'sha256'), 'hex');

  return jsonb_build_object(
    'v', 1,
    'loan_id', p_loan_id,
    'phase', p_phase,
    'nonce', v_nonce,
    'exp', v_exp_epoch,
    'sig', v_sig,
    'expires_at', v_exp_ts
  );
end;
$$;

drop function if exists public.confirm_handover_qr(uuid, text, text, bigint, text, text);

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
      perform 1 from public.listings where id = v_loan.listing_id for update;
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
        'photo_angles', p_photo_angles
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

    -- Lift system overdue borrow_lock if borrower now has zero overdue loans
    if not exists (
      select 1 from public.loans
      where borrower_id = v_loan.borrower_id
        and id <> v_loan.id
        and status = 'overdue'
    ) then
      update public.sanctions
      set lifted_at = now(),
          lift_reason = 'All overdue items returned.'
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
        'photo_angles', p_photo_angles
      )
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.lender_id,
      'loan_returned',
      'Return confirmed via QR',
      'Return for "' || v_loan.item_title || '" is verified with condition photos.',
      'loan',
      v_loan.id
    );
  end if;

  return v_loan;
end;
$$;

grant execute on function public.confirm_handover_qr(uuid, text, text, bigint, text, text, jsonb, text[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Fallback When Borrower Won't Scan: Lender-Attested Pickup (24h Window)
-- ----------------------------------------------------------------------------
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
    perform 1 from public.listings where id = v_loan.listing_id for update;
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
      'photo_angles', p_photo_angles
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

grant execute on function public.lender_attest_pickup(uuid, text, jsonb, text[]) to authenticated;

create or replace function public.respond_attested_pickup(
  p_loan_id uuid,
  p_decision text,
  p_dispute_category text default null,
  p_reason text default null,
  p_photo_path text default null,
  p_checklist jsonb default '[]'::jsonb
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_handover public.handovers;
  v_clean_reason text := btrim(coalesce(p_reason, ''));
  v_cat text := btrim(coalesce(p_dispute_category, ''));
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_decision not in ('confirm', 'dispute') then
    raise exception 'Decision must be confirm or dispute.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.borrower_id <> v_uid then
    raise exception 'Only the borrower can confirm or dispute an attested pickup.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Loan is no longer awaiting pickup confirmation.' using errcode = 'check_violation';
  end if;

  select * into v_handover
  from public.handovers
  where loan_id = p_loan_id and phase = 'pickup'
  for update;

  if not found or v_handover.method <> 'lender_attested' then
    raise exception 'This loan was not handed over via lender attestation.' using errcode = 'check_violation';
  end if;

  if v_handover.confirmed_at is not null and p_decision = 'confirm' then
    return v_loan;
  end if;

  if p_photo_path is not null and not public.is_valid_handover_photo_path(p_loan_id, 'pickup', p_photo_path) then
    raise exception 'Invalid borrower condition photo path.' using errcode = 'check_violation';
  end if;

  if p_decision = 'confirm' then
    if not public.checklist_covers_snapshot(v_loan.accessories_snapshot, p_checklist) then
      raise exception 'Confirm every listed accessory before confirming pickup.' using errcode = 'check_violation';
    end if;

    update public.handovers
    set confirmed_at = now(),
        confirmed_by = 'borrower_tap',
        borrower_checklist = coalesce(p_checklist, '[]'::jsonb),
        borrower_photo_path = coalesce(p_photo_path, borrower_photo_path),
        borrower_photo_at = case when p_photo_path is not null then now() else borrower_photo_at end
    where id = v_handover.id;

    perform public.log_event(
      v_loan.id,
      'handover_borrower_confirmed',
      v_loan.status,
      v_loan.status,
      v_uid,
      'borrower',
      jsonb_build_object('method', 'lender_attested', 'accessories', p_checklist)
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.lender_id,
      'pickup_confirmed',
      'Borrower confirmed pickup',
      'Borrower confirmed receipt of "' || v_loan.item_title || '".',
      'loan',
      v_loan.id
    );
  else
    if v_handover.confirmed_at is not null then
      raise exception 'Attested pickup confirmation window already closed; open a regular loan dispute instead.'
        using errcode = 'check_violation';
    end if;

    if v_cat not in ('not_received', 'not_as_described', 'missing_accessory', 'damage') then
      v_cat := 'not_received';
    end if;
    if char_length(v_clean_reason) < 5 then
      raise exception 'Provide at least 5 characters explaining the issue.' using errcode = 'check_violation';
    end if;

    if p_photo_path is not null then
      update public.handovers
      set borrower_photo_path = p_photo_path,
          borrower_photo_at = now()
      where id = v_handover.id;
    end if;

    update public.loans
    set status = 'disputed',
        dispute_reason = '[' || v_cat || '] ' || v_clean_reason,
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null then
      update public.listings set is_available = false, updated_at = now() where id = v_loan.listing_id;
    end if;

    perform public.log_event(
      v_loan.id,
      'attested_pickup_disputed',
      'handed_over',
      'disputed',
      v_uid,
      'borrower',
      jsonb_build_object('category', v_cat, 'reason', v_clean_reason)
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.lender_id,
      'loan_disputed',
      'Pickup disputed by borrower',
      'Borrower disputed attested pickup of "' || v_loan.item_title || '" (' || v_cat || '). Admins will review.',
      'loan',
      v_loan.id
    );
  end if;

  return v_loan;
end;
$$;

grant execute on function public.respond_attested_pickup(uuid, text, text, text, text, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- 8. Auto-Confirm Expired Lender-Attested Handovers (pg_cron + App-Open Catch-Up)
-- ----------------------------------------------------------------------------
create or replace function public.process_pending_attested_handovers()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec record;
  v_count integer := 0;
begin
  for v_rec in
    select h.id as handover_id, h.loan_id, l.lender_id, l.borrower_id, l.item_title, l.status
    from public.handovers h
    join public.loans l on l.id = h.loan_id
    where h.phase = 'pickup'
      and h.method = 'lender_attested'
      and h.confirmed_at is null
      and h.confirm_deadline is not null
      and h.confirm_deadline <= now()
      and l.status in ('handed_over', 'overdue')
    for update of h skip locked
  loop
    update public.handovers
    set confirmed_at = now(),
        confirmed_by = 'auto_cron'
    where id = v_rec.handover_id
      and confirmed_at is null;

    if found then
      v_count := v_count + 1;

      perform public.log_event(
        v_rec.loan_id,
        'handover_auto_confirmed',
        v_rec.status,
        v_rec.status,
        null,
        'system',
        jsonb_build_object('method', 'lender_attested', 'confirmed_by', 'auto_cron')
      );

      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values
        (
          v_rec.borrower_id,
          'handover_auto_confirmed',
          'Pickup auto-confirmed after 24h',
          'No dispute was submitted within the confirmation window for "' || v_rec.item_title || '".',
          'loan',
          v_rec.loan_id
        ),
        (
          v_rec.lender_id,
          'handover_auto_confirmed',
          'Attested pickup auto-confirmed',
          'Pickup for "' || v_rec.item_title || '" auto-confirmed after 24h with no objection.',
          'loan',
          v_rec.loan_id
        );
    end if;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.process_pending_attested_handovers() from public, anon, authenticated;

-- Update sync_my_loan_reminders() so app open also triggers idempotent auto-confirm
-- and avoids flagging overdue while a lender_attested pickup is still unconfirmed inside its 24h window.
create or replace function public.sync_my_loan_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_created integer := 0;
  v_row_count integer;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    return 0;
  end if;

  perform public.process_pending_attested_handovers();

  update public.loans l
  set status = 'overdue', updated_at = now()
  where l.status = 'handed_over'
    and l.due_at < now()
    and (l.borrower_id = v_uid or l.lender_id = v_uid)
    and not exists (
      select 1
      from public.handovers h
      where h.loan_id = l.id
        and h.phase = 'pickup'
        and h.method = 'lender_attested'
        and h.confirmed_at is null
        and h.confirm_deadline > now()
    );

  for v_loan in
    select *
    from public.loans
    where status in ('handed_over', 'overdue')
      and (borrower_id = v_uid or lender_id = v_uid)
  loop
    if v_loan.status = 'handed_over'
       and v_loan.due_at > now()
       and v_loan.due_at <= now() + interval '24 hours' then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values (
        v_loan.borrower_id,
        'reminder_24h',
        'Return due within 24 hours',
        '"' || v_loan.item_title || '" is due back soon. Plan your QR return.',
        'loan',
        v_loan.id
      )
      on conflict (user_id, ref_id, type)
      where ref_type = 'loan' and type in ('reminder_24h', 'reminder_due', 'reminder_overdue')
      do nothing;
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;
    end if;

    if v_loan.status = 'overdue' or (
      v_loan.due_at <= now()
      and not exists (
        select 1
        from public.handovers h
        where h.loan_id = v_loan.id
          and h.phase = 'pickup'
          and h.method = 'lender_attested'
          and h.confirmed_at is null
          and h.confirm_deadline > now()
      )
    ) then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values (
        v_loan.borrower_id,
        'reminder_due',
        'Return due now',
        '"' || v_loan.item_title || '" has reached its return time. Please meet the lender.',
        'loan',
        v_loan.id
      )
      on conflict (user_id, ref_id, type)
      where ref_type = 'loan' and type in ('reminder_24h', 'reminder_due', 'reminder_overdue')
      do nothing;
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;

      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values (
        v_loan.borrower_id,
        'reminder_overdue',
        'Loan overdue',
        '"' || v_loan.item_title || '" is overdue. Return it promptly to protect your Karma.',
        'loan',
        v_loan.id
      )
      on conflict (user_id, ref_id, type)
      where ref_type = 'loan' and type in ('reminder_24h', 'reminder_due', 'reminder_overdue')
      do nothing;
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;

      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values (
        v_loan.lender_id,
        'reminder_overdue',
        'Lent item is overdue',
        '"' || v_loan.item_title || '" is past its return time. Remind the borrower in loan chat.',
        'loan',
        v_loan.id
      )
      on conflict (user_id, ref_id, type)
      where ref_type = 'loan' and type in ('reminder_24h', 'reminder_due', 'reminder_overdue')
      do nothing;
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;
    end if;
  end loop;

  return v_created;
end;
$$;

-- Schedule pg_cron auto-confirm safely if pg_cron extension is active
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pu_padosi_auto_confirm_attested') then
      perform cron.unschedule('pu_padosi_auto_confirm_attested');
    end if;
    perform cron.schedule(
      'pu_padosi_auto_confirm_attested',
      '*/15 * * * *',
      $cron$select public.process_pending_attested_handovers();$cron$
    );
  end if;
exception when others then
  -- pg_cron not enabled on project; app-open sweep handles idempotent catch-up
  null;
end
$$;
