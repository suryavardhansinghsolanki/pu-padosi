-- ============================================================================
-- PU Padosi - Phase 8 Addendum: Listing Modes (Give Free / Lend Free / Lend Paid / Sell)
--             & Custom Available-Until Date Auto-Expiry
-- ============================================================================

-- 1. Extend listings table safely
alter table public.listings
  add column if not exists listing_mode text not null default 'lend_free'
    check (listing_mode in ('give_free', 'lend_free', 'lend_paid', 'sell')),
  add column if not exists price_inr integer
    check (price_inr is null or (price_inr > 0 and price_inr <= 100000)),
  add column if not exists is_lifetime boolean not null default false,
  add column if not exists available_until timestamptz;

alter table public.listings
  alter column max_duration_hours drop not null;

alter table public.listings
  drop constraint if exists listings_max_duration_hours_check;

alter table public.listings
  add constraint listings_max_duration_hours_check
  check (max_duration_hours is null or max_duration_hours >= 1);

create index if not exists idx_listings_available_until
  on public.listings(available_until)
  where is_available = true and available_until is not null;

-- 2. Enforce pricing & lifetime consistency in guard_listing_writes()
create or replace function public.guard_listing_writes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.contains_prohibited_item_terms(new.title, new.description) then
    raise exception 'Prohibited item detected. Money, medicines, weapons, vehicles, gas cylinders, and ID documents are not allowed on PU Padosi.'
      using errcode = 'check_violation';
  end if;

  if new.listing_mode in ('lend_paid', 'sell') then
    if new.price_inr is null or new.price_inr <= 0 then
      raise exception 'Please enter a valid price in Rupees (₹) for paid rent or sell listings.'
        using errcode = 'check_violation';
    end if;
  else
    new.price_inr := null;
  end if;

  if new.listing_mode in ('give_free', 'sell') then
    new.is_lifetime := true;
    new.max_duration_hours := null;
    new.available_until := null;
  else
    new.is_lifetime := false;
    if new.available_until is not null and tg_op = 'INSERT' and new.available_until <= now() then
      raise exception 'Available-until date must be in the future.'
        using errcode = 'check_violation';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if not public.is_admin() and auth.uid() is not null then
      if new.owner_id is distinct from old.owner_id then
        raise exception 'Listing owner cannot be changed.' using errcode = 'insufficient_privilege';
      end if;
      if new.is_hidden is distinct from old.is_hidden then
        raise exception 'Only admins can hide or unhide listings.' using errcode = 'insufficient_privilege';
      end if;
    end if;
    new.updated_at := now();
  end if;

  return new;
end;
$$;

-- 3. Auto-expire listings whose available_until date has passed
create or replace function public.sync_expired_listings()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.listings
  set is_available = false,
      updated_at = now()
  where is_available = true
    and available_until is not null
    and available_until <= now();

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

grant execute on function public.sync_expired_listings() to authenticated;

-- 4. Guard request_listing_loan() against expired available_until listings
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
    'New item request',
    'A Padosi sent a request for "' || v_listing.title || '".',
    'loan',
    v_loan.id
  );

  return v_loan;
end;
$$;
