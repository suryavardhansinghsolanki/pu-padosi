-- ============================================================================
-- PU Padosi - Security Audit Fixes (#2, #3, #4, #5, #6, #8)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Fix #6 Helper: Symmetric Block Check
-- ----------------------------------------------------------------------------
create or replace function public.is_blocked_between(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.blocks b
    where (b.blocker_id = user_a and b.blocked_id = user_b)
       or (b.blocker_id = user_b and b.blocked_id = user_a)
  );
$$;

-- ----------------------------------------------------------------------------
-- Fix #2 & #6: Offer Listing Ownership + Block Check
-- ----------------------------------------------------------------------------
drop policy if exists "Verified users create offer on open requests" on public.request_offers;
create policy "Verified users create offer on open requests"
  on public.request_offers for insert
  to authenticated
  with check (
    public.is_verified_campus_user()
    and lender_id = auth.uid()
    and (
      listing_id is null
      or exists (
        select 1 from public.listings l
        where l.id = listing_id
          and l.owner_id = auth.uid()
          and l.deleted_at is null
          and l.is_hidden = false
      )
    )
    and exists (
      select 1 from public.borrow_requests r
      where r.id = request_id
        and r.status = 'open'
        and r.borrower_id <> auth.uid()
        and not public.is_blocked_between(r.borrower_id, auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- Fix #3: Prevent Borrower Direct Status Tampering or Deleting Accepted Requests
-- ----------------------------------------------------------------------------
create or replace function public.guard_borrow_request_writes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_rpc boolean := (current_setting('app.request_rpc', true) = 'on');
begin
  if public.contains_prohibited_item_terms(new.title, new.notes) then
    raise exception 'Prohibited item detected. Money, medicines, weapons, vehicles, gas cylinders, and ID documents cannot be requested on PU Padosi.'
      using errcode = 'check_violation';
  end if;

  if tg_op = 'UPDATE' then
    if not public.is_admin() and not v_is_rpc and auth.uid() is not null then
      if new.borrower_id is distinct from old.borrower_id then
        raise exception 'Request owner cannot be changed.' using errcode = 'insufficient_privilege';
      end if;
      if new.accepted_offer_id is distinct from old.accepted_offer_id then
        raise exception 'Accepted offer can only be set via accept_request_offer RPC.' using errcode = 'insufficient_privilege';
      end if;
      if new.status is distinct from old.status then
        if not (old.status = 'open' and new.status = 'cancelled') then
          raise exception 'Borrowers can only cancel an open request directly.' using errcode = 'insufficient_privilege';
        end if;
      end if;
    end if;
    new.updated_at := now();
  end if;

  return new;
end;
$$;

drop policy if exists "Borrowers or admins delete requests" on public.borrow_requests;
create policy "Borrowers or admins delete requests"
  on public.borrow_requests for delete
  to authenticated
  using (
    (borrower_id = auth.uid() and status = 'open' and public.is_verified_campus_user())
    or public.is_admin()
  );

-- ----------------------------------------------------------------------------
-- Fix #4: Tie listing-photos Storage SELECT to Visible Non-Deleted Listings
-- ----------------------------------------------------------------------------
drop policy if exists "Campus users view listing photos" on storage.objects;
create policy "Campus users view listing photos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'listing-photos'
    and public.is_verified_campus_user()
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.listings l
        where l.deleted_at is null
          and l.is_hidden = false
          and name = any(l.photo_paths)
      )
    )
  );

-- ----------------------------------------------------------------------------
-- Fix #5: Strict Handover Photo Path Validation & Post-Confirm Immutability
-- ----------------------------------------------------------------------------
create or replace function public.is_valid_handover_photo_path(
  p_loan_id uuid,
  p_phase text,
  p_path text
)
returns boolean
language sql
immutable
as $$
  select coalesce(p_path, '') ~ (
    '^' || p_loan_id::text || '/' || p_phase || '-(lender|borrower)-[0-9]+-[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$'
  );
$$;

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

  if not public.is_valid_handover_photo_path(p_loan_id, p_phase, p_photo_path) then
    raise exception 'Invalid handover photo storage path.' using errcode = 'check_violation';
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
        lender_photo_at = now()
    where id = v_handover.id
    returning * into v_handover;
  else
    update public.handovers
    set borrower_photo_path = p_photo_path,
        borrower_photo_at = now()
    where id = v_handover.id
    returning * into v_handover;
  end if;

  return v_handover;
end;
$$;

-- ----------------------------------------------------------------------------
-- Fix #5 & #6: Enforce Block Checks & Path Validation in Loan/QR RPCs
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

  if v_offer.listing_id is not null and exists (
    select 1 from public.loans
    where listing_id = v_offer.listing_id
      and status in ('accepted', 'handed_over', 'overdue', 'disputed')
  ) then
    raise exception 'The linked item is already in an active loan.' using errcode = 'check_violation';
  end if;

  if v_offer.listing_id is not null then
    select estimated_value_inr into v_est_value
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

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Handover blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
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

  if not public.is_valid_handover_photo_path(p_loan_id, p_phase, p_borrower_photo_path) then
    raise exception 'Invalid borrower condition photo path.' using errcode = 'check_violation';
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

  if v_handover.confirmed_at is not null then
    raise exception 'Handover already confirmed.' using errcode = 'check_violation';
  end if;

  update public.handover_tokens
  set used_at = now()
  where id = v_token.id;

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
      perform set_config('app.request_rpc', 'on', true);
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

-- ----------------------------------------------------------------------------
-- Fix #8: Admin Profile Access Audit Logging
-- ----------------------------------------------------------------------------
create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete cascade,
  action text not null,
  target_type text not null,
  target_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_audit_logs_created
  on public.admin_audit_logs(created_at desc);

alter table public.admin_audit_logs enable row level security;

drop policy if exists "Admins read audit logs" on public.admin_audit_logs;
create policy "Admins read audit logs"
  on public.admin_audit_logs for select
  to authenticated
  using (public.is_admin());

create or replace function public.admin_list_profiles(p_limit integer default 200)
returns setof public.profiles
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can access the full user directory.' using errcode = 'insufficient_privilege';
  end if;

  insert into public.admin_audit_logs (admin_id, action, target_type, details)
  values (
    auth.uid(),
    'view_user_directory',
    'profiles',
    jsonb_build_object('limit', least(greatest(p_limit, 1), 500))
  );

  return query
  select *
  from public.profiles
  order by created_at desc
  limit least(greatest(p_limit, 1), 500);
end;
$$;

grant execute on function public.admin_list_profiles(integer) to authenticated;
