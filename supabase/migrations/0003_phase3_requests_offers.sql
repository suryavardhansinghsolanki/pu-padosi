-- ============================================================================
-- PU Padosi - Phase 3: Ask-First Borrow Requests & Lender Offers (Realtime)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Borrow Requests Table
-- ----------------------------------------------------------------------------
create table if not exists public.borrow_requests (
  id uuid primary key default gen_random_uuid(),
  borrower_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 100),
  category text not null check (
    category in (
      'Books & Notes',
      'Electronics',
      'Stationery',
      'Lab Equipment',
      'Sports',
      'Hostel Essentials',
      'Other'
    )
  ),
  notes text not null default '' check (char_length(notes) <= 500),
  needed_from timestamptz not null,
  needed_until timestamptz not null,
  zone_id uuid not null references public.zones(id),
  meetup_point_id uuid references public.meetup_points(id),
  status text not null default 'open' check (status in ('open', 'accepted', 'fulfilled', 'cancelled')),
  accepted_offer_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint borrow_requests_time_window_check check (needed_until > needed_from)
);

create index if not exists idx_borrow_requests_status_zone
  on public.borrow_requests(status, zone_id, created_at desc);

create index if not exists idx_borrow_requests_borrower_id
  on public.borrow_requests(borrower_id);

-- Enforce prohibited-item check on requests too
create or replace function public.guard_borrow_request_writes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.contains_prohibited_item_terms(new.title, new.notes) then
    raise exception 'Prohibited item detected. Money, medicines, weapons, vehicles, gas cylinders, and ID documents cannot be requested on PU Padosi.'
      using errcode = 'check_violation';
  end if;

  if tg_op = 'UPDATE' then
    if not public.is_admin() and auth.uid() is not null then
      if new.borrower_id is distinct from old.borrower_id then
        raise exception 'Request owner cannot be changed.' using errcode = 'insufficient_privilege';
      end if;
    end if;
    new.updated_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_borrow_request_writes on public.borrow_requests;
create trigger trg_guard_borrow_request_writes
  before insert or update on public.borrow_requests
  for each row
  execute function public.guard_borrow_request_writes();

-- ----------------------------------------------------------------------------
-- 2. Request Offers Table
-- ----------------------------------------------------------------------------
create table if not exists public.request_offers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.borrow_requests(id) on delete cascade,
  lender_id uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid references public.listings(id) on delete set null,
  message text not null check (char_length(btrim(message)) between 3 and 400),
  meetup_point_id uuid references public.meetup_points(id),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_request_offers_request_id on public.request_offers(request_id);
create index if not exists idx_request_offers_lender_id on public.request_offers(lender_id);

-- Prevent duplicate active offers by the same lender on a single request
create unique index if not exists uq_request_lender_active_offer
  on public.request_offers(request_id, lender_id)
  where status in ('pending', 'accepted');

-- ----------------------------------------------------------------------------
-- 3. Server-Side RPC: Accept an Offer Atomically
-- ----------------------------------------------------------------------------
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

  update public.request_offers
  set status = 'accepted',
      updated_at = now()
  where id = p_offer_id;

  update public.request_offers
  set status = 'declined',
      updated_at = now()
  where request_id = p_request_id
    and id <> p_offer_id
    and status = 'pending';

  update public.borrow_requests
  set status = 'accepted',
      accepted_offer_id = p_offer_id,
      updated_at = now()
  where id = p_request_id
  returning * into v_request;

  return jsonb_build_object(
    'request', to_jsonb(v_request),
    'accepted_offer_id', p_offer_id
  );
end;
$$;

grant execute on function public.accept_request_offer(uuid, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
alter table public.borrow_requests enable row level security;
alter table public.request_offers enable row level security;

drop policy if exists "Verified users read campus requests" on public.borrow_requests;
create policy "Verified users read campus requests"
  on public.borrow_requests for select
  to authenticated
  using (public.is_verified_campus_user());

drop policy if exists "Onboarded users create own requests" on public.borrow_requests;
create policy "Onboarded users create own requests"
  on public.borrow_requests for insert
  to authenticated
  with check (
    public.is_verified_campus_user()
    and borrower_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.onboarding_completed = true
    )
  );

drop policy if exists "Borrowers or admins update requests" on public.borrow_requests;
create policy "Borrowers or admins update requests"
  on public.borrow_requests for update
  to authenticated
  using (
    (borrower_id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  )
  with check (
    (borrower_id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  );

drop policy if exists "Borrowers or admins delete requests" on public.borrow_requests;
create policy "Borrowers or admins delete requests"
  on public.borrow_requests for delete
  to authenticated
  using (
    (borrower_id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  );

-- Offers: visible only to the offering lender, the request's borrower, or admins
drop policy if exists "Participants read request offers" on public.request_offers;
create policy "Participants read request offers"
  on public.request_offers for select
  to authenticated
  using (
    public.is_verified_campus_user()
    and (
      lender_id = auth.uid()
      or exists (
        select 1 from public.borrow_requests r
        where r.id = request_id and r.borrower_id = auth.uid()
      )
      or public.is_admin()
    )
  );

drop policy if exists "Verified users create offer on open requests" on public.request_offers;
create policy "Verified users create offer on open requests"
  on public.request_offers for insert
  to authenticated
  with check (
    public.is_verified_campus_user()
    and lender_id = auth.uid()
    and exists (
      select 1 from public.borrow_requests r
      where r.id = request_id
        and r.status = 'open'
        and r.borrower_id <> auth.uid()
    )
  );

drop policy if exists "Lenders withdraw own pending offers or admin updates" on public.request_offers;
create policy "Lenders withdraw own pending offers or admin updates"
  on public.request_offers for update
  to authenticated
  using (
    (lender_id = auth.uid() and status = 'pending' and public.is_verified_campus_user())
    or public.is_admin()
  )
  with check (
    (lender_id = auth.uid() and status = 'withdrawn' and public.is_verified_campus_user())
    or public.is_admin()
  );

-- ----------------------------------------------------------------------------
-- 5. Enable Supabase Realtime for Live Requests & Offers
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'borrow_requests'
    ) then
      alter publication supabase_realtime add table public.borrow_requests;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'request_offers'
    ) then
      alter publication supabase_realtime add table public.request_offers;
    end if;
  end if;
end
$$;
