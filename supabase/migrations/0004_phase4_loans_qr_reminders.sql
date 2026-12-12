-- ============================================================================
-- PU Padosi - Phase 4: Loans State Machine, Signed QR Handover, Photos & Reminders
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Private Signing Secret (Never exposed to PostgREST / anon / authenticated)
-- ----------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.app_secrets (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);

revoke all on table private.app_secrets from public, anon, authenticated;

insert into private.app_secrets (key, value)
values ('qr_hmac_secret', encode(gen_random_bytes(32), 'hex'))
on conflict (key) do nothing;

-- ----------------------------------------------------------------------------
-- 2. Loans Table & Single-Active-Loan Guarantee
-- ----------------------------------------------------------------------------
create table if not exists public.loans (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references public.listings(id) on delete set null,
  request_id uuid references public.borrow_requests(id) on delete set null,
  lender_id uuid not null references public.profiles(id) on delete cascade,
  borrower_id uuid not null references public.profiles(id) on delete cascade,
  item_title text not null check (char_length(btrim(item_title)) between 2 and 120),
  meetup_point_id uuid references public.meetup_points(id),
  borrower_note text not null default '' check (char_length(borrower_note) <= 400),
  status text not null default 'requested' check (
    status in (
      'requested',
      'accepted',
      'handed_over',
      'returned',
      'rejected',
      'cancelled',
      'overdue',
      'disputed'
    )
  ),
  due_at timestamptz not null,
  accepted_at timestamptz,
  handed_over_at timestamptz,
  returned_at timestamptz,
  dispute_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loans_distinct_parties check (lender_id <> borrower_id)
);

create index if not exists idx_loans_lender_id on public.loans(lender_id, created_at desc);
create index if not exists idx_loans_borrower_id on public.loans(borrower_id, created_at desc);
create index if not exists idx_loans_status_due on public.loans(status, due_at);

-- Guarantee: one item cannot be in two active loans simultaneously
create unique index if not exists uq_active_loan_per_listing
  on public.loans(listing_id)
  where listing_id is not null
    and status in ('accepted', 'handed_over', 'overdue', 'disputed');

-- ----------------------------------------------------------------------------
-- 3. Handover Tokens (2-min single-use) & Handover Condition Records
-- ----------------------------------------------------------------------------
create table if not exists public.handover_tokens (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete cascade,
  phase text not null check (phase in ('pickup', 'return')),
  nonce_hash text not null,
  issued_by uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_handover_tokens_loan_phase
  on public.handover_tokens(loan_id, phase, created_at desc);

create table if not exists public.handovers (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete cascade,
  phase text not null check (phase in ('pickup', 'return')),
  lender_photo_path text,
  lender_photo_at timestamptz,
  borrower_photo_path text,
  borrower_photo_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (loan_id, phase)
);

-- ----------------------------------------------------------------------------
-- 4. Notifications Table (Reminders + Loan Events)
-- ----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null,
  ref_type text,
  ref_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_created
  on public.notifications(user_id, created_at desc);

-- Idempotent reminder dedupe per user/loan/reminder phase
create unique index if not exists uq_notification_loan_reminder
  on public.notifications(user_id, ref_id, type)
  where ref_type = 'loan' and type in ('reminder_24h', 'reminder_due', 'reminder_overdue');

-- ----------------------------------------------------------------------------
-- 5. Helper: Allowed State Transitions & Loan Creation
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
  where id = p_listing_id and deleted_at is null and is_hidden = false;

  if not found then
    raise exception 'Listing not found.' using errcode = 'no_data_found';
  end if;

  if v_listing.owner_id = v_uid then
    raise exception 'You cannot borrow your own listing.' using errcode = 'check_violation';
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
    'New borrow request',
    'A Padosi requested to borrow "' || v_listing.title || '".',
    'loan',
    v_loan.id
  );

  return v_loan;
end;
$$;

grant execute on function public.request_listing_loan(uuid, timestamptz, uuid, text) to authenticated;

-- Upgrade Phase 3's accept_request_offer to also create the accepted Loan atomically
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

  if v_offer.listing_id is not null and exists (
    select 1 from public.loans
    where listing_id = v_offer.listing_id
      and status in ('accepted', 'handed_over', 'overdue', 'disputed')
  ) then
    raise exception 'The linked item is already in an active loan.' using errcode = 'check_violation';
  end if;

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

-- Server-Enforced Loan State Machine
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

  -- Enforce strict transition matrix
  if v_loan.status = 'requested' and p_next_status = 'accepted' then
    if v_uid <> v_loan.lender_id and not v_is_admin then
      raise exception 'Only the lender can accept a borrow request.' using errcode = 'insufficient_privilege';
    end if;
    if v_loan.listing_id is not null and exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'This item already has another active loan.' using errcode = 'check_violation';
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

    update public.loans
    set status = 'cancelled', updated_at = now()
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

grant execute on function public.transition_loan_status(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Condition Photos + 2-Minute Server-Signed Single-Use QR Handover RPCs
-- ----------------------------------------------------------------------------
create or replace function public.save_handover_photo(
  p_loan_id uuid,
  p_phase text,
  p_photo_path text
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

  if coalesce(btrim(p_photo_path), '') = '' then
    raise exception 'Photo path is required.' using errcode = 'check_violation';
  end if;

  select * into v_loan from public.loans where id = p_loan_id;
  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid <> v_loan.lender_id and v_uid <> v_loan.borrower_id then
    raise exception 'Only loan participants may attach handover photos.' using errcode = 'insufficient_privilege';
  end if;

  insert into public.handovers (loan_id, phase)
  values (p_loan_id, p_phase)
  on conflict (loan_id, phase) do nothing;

  if v_uid = v_loan.lender_id then
    update public.handovers
    set lender_photo_path = p_photo_path,
        lender_photo_at = now()
    where loan_id = p_loan_id and phase = p_phase
    returning * into v_handover;
  else
    update public.handovers
    set borrower_photo_path = p_photo_path,
        borrower_photo_at = now()
    where loan_id = p_loan_id and phase = p_phase
    returning * into v_handover;
  end if;

  return v_handover;
end;
$$;

grant execute on function public.save_handover_photo(uuid, text, text) to authenticated;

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

  select * into v_loan from public.loans where id = p_loan_id;
  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.lender_id <> v_uid then
    raise exception 'Only the lender can display the handover QR code.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase = 'pickup' and v_loan.status <> 'accepted' then
    raise exception 'Pickup QR requires loan status to be accepted.' using errcode = 'check_violation';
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

  -- Invalidate prior unused tokens for this loan & phase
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

grant execute on function public.issue_handover_qr(uuid, text) to authenticated;

create or replace function public.confirm_handover_qr(
  p_loan_id uuid,
  p_phase text,
  p_nonce text,
  p_exp bigint,
  p_sig text,
  p_borrower_photo_path text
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
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase not in ('pickup', 'return') then
    raise exception 'Invalid handover phase.' using errcode = 'check_violation';
  end if;

  if coalesce(btrim(p_borrower_photo_path), '') = '' then
    raise exception 'Borrower condition photo is required to complete handover.' using errcode = 'check_violation';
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

  if p_phase = 'pickup' and v_loan.status <> 'accepted' then
    raise exception 'Loan is not ready for pickup.' using errcode = 'check_violation';
  end if;

  if p_phase = 'return' and v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Loan is not active for return.' using errcode = 'check_violation';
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

  -- Mark token single-use consumed
  update public.handover_tokens
  set used_at = now()
  where id = v_token.id;

  -- Save borrower condition photo & server handover confirmation timestamp
  update public.handovers
  set borrower_photo_path = p_borrower_photo_path,
      borrower_photo_at = now(),
      confirmed_at = now()
  where id = v_handover.id;

  if p_phase = 'pickup' then
    update public.loans
    set status = 'handed_over',
        handed_over_at = now(),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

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
      update public.borrow_requests
      set status = 'fulfilled', updated_at = now()
      where id = v_loan.request_id;
    end if;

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

grant execute on function public.confirm_handover_qr(uuid, text, text, bigint, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Return Reminders & Overdue Transition RPC (Runs idempotently on app open)
-- ----------------------------------------------------------------------------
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

  -- Flip any handed_over loans involving caller that are now past due_at to overdue
  update public.loans
  set status = 'overdue', updated_at = now()
  where status = 'handed_over'
    and due_at < now()
    and (borrower_id = v_uid or lender_id = v_uid);

  for v_loan in
    select *
    from public.loans
    where status in ('handed_over', 'overdue')
      and (borrower_id = v_uid or lender_id = v_uid)
  loop
    -- 24h before due reminder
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

    -- Due time / Overdue reminders
    if v_loan.due_at <= now() then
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

grant execute on function public.sync_my_loan_reminders() to authenticated;

-- ----------------------------------------------------------------------------
-- 8. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
alter table public.loans enable row level security;
alter table public.handover_tokens enable row level security;
alter table public.handovers enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "Participants or admins read loans" on public.loans;
create policy "Participants or admins read loans"
  on public.loans for select
  to authenticated
  using (
    public.is_verified_campus_user()
    and (lender_id = auth.uid() or borrower_id = auth.uid() or public.is_admin())
  );

-- Direct client inserts/updates on loans are disallowed; use RPCs for state safety
drop policy if exists "Participants or admins read handovers" on public.handovers;
create policy "Participants or admins read handovers"
  on public.handovers for select
  to authenticated
  using (
    public.is_verified_campus_user()
    and (
      exists (
        select 1 from public.loans l
        where l.id = loan_id
          and (l.lender_id = auth.uid() or l.borrower_id = auth.uid())
      )
      or public.is_admin()
    )
  );

drop policy if exists "Users read own notifications" on public.notifications;
create policy "Users read own notifications"
  on public.notifications for select
  to authenticated
  using (user_id = auth.uid() and public.is_verified_campus_user());

drop policy if exists "Users mark own notifications read" on public.notifications;
create policy "Users mark own notifications read"
  on public.notifications for update
  to authenticated
  using (user_id = auth.uid() and public.is_verified_campus_user())
  with check (user_id = auth.uid() and public.is_verified_campus_user());

-- ----------------------------------------------------------------------------
-- 9. Private Storage Bucket: handover-photos (Strictly Loan Participants Only)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'handover-photos',
  'handover-photos',
  false,
  524288,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Loan participants read handover photos" on storage.objects;
create policy "Loan participants read handover photos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'handover-photos'
    and public.is_verified_campus_user()
    and (
      public.is_admin()
      or exists (
        select 1 from public.loans l
        where l.id::text = (storage.foldername(name))[1]
          and (l.lender_id = auth.uid() or l.borrower_id = auth.uid())
      )
    )
  );

drop policy if exists "Loan participants upload handover photos" on storage.objects;
create policy "Loan participants upload handover photos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'handover-photos'
    and public.is_verified_campus_user()
    and exists (
      select 1 from public.loans l
      where l.id::text = (storage.foldername(name))[1]
        and (l.lender_id = auth.uid() or l.borrower_id = auth.uid())
    )
  );

-- Realtime for notifications & loans
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'loans'
    ) then
      alter publication supabase_realtime add table public.loans;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
    ) then
      alter publication supabase_realtime add table public.notifications;
    end if;
  end if;
end
$$;
