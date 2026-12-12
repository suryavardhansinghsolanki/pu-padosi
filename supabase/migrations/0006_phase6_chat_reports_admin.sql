-- ============================================================================
-- PU Padosi - Phase 6: Per-Loan Realtime Chat, Masking, Report/Block & Admin
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Blocks Table & Interaction Guard
-- ----------------------------------------------------------------------------
create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_distinct_users check (blocker_id <> blocked_id)
);

create index if not exists idx_blocks_blocked_id on public.blocks(blocked_id);

create or replace function public.is_blocked_between(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.blocks b
    where (b.blocker_id = user_a and b.blocked_id = user_b)
       or (b.blocker_id = user_b and b.blocked_id = user_a)
  );
$$;

-- Enforce block guard on borrow_requests offers & listing loans
create or replace function public.guard_offer_block_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_borrower_id uuid;
begin
  select borrower_id into v_borrower_id
  from public.borrow_requests
  where id = new.request_id;

  if v_borrower_id is not null and public.is_blocked_between(new.lender_id, v_borrower_id) then
    raise exception 'Interaction blocked between these campus users.' using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_offer_block_check on public.request_offers;
create trigger trg_guard_offer_block_check
  before insert on public.request_offers
  for each row
  execute function public.guard_offer_block_check();

-- Upgrade request_listing_loan to reject blocked pairs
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

  if public.is_blocked_between(v_uid, v_listing.owner_id) then
    raise exception 'You cannot interact with this user because a block is active.' using errcode = 'insufficient_privilege';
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

-- ----------------------------------------------------------------------------
-- 2. Per-Loan Chat Messages + Server Contact Masking
-- ----------------------------------------------------------------------------
create or replace function public.mask_sensitive_contact_text(raw_input text)
returns text
language plpgsql
immutable
as $$
declare
  v_out text := btrim(coalesce(raw_input, ''));
begin
  -- Mask email addresses
  v_out := regexp_replace(
    v_out,
    '[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}',
    '[email hidden]',
    'gi'
  );
  -- Mask phone numbers (7+ digits with optional +91, spaces, hyphens, parentheses)
  v_out := regexp_replace(
    v_out,
    '(\+?\d[\d\s\-\(\)]{6,}\d)',
    '[phone hidden]',
    'g'
  );
  return v_out;
end;
$$;

create table if not exists public.loan_messages (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body_masked text not null check (char_length(btrim(body_masked)) between 1 and 800),
  created_at timestamptz not null default now()
);

create index if not exists idx_loan_messages_loan_created
  on public.loan_messages(loan_id, created_at asc);

create or replace function public.guard_and_mask_loan_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans;
  v_recipient uuid;
begin
  select * into v_loan from public.loans where id = new.loan_id;
  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if new.sender_id <> v_loan.lender_id and new.sender_id <> v_loan.borrower_id then
    raise exception 'Only loan participants may send chat messages.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status not in ('accepted', 'handed_over', 'overdue', 'disputed') then
    raise exception 'Chat is only active after acceptance and becomes read-only once closed.' using errcode = 'check_violation';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Chat disabled because a user block is active.' using errcode = 'insufficient_privilege';
  end if;

  new.body_masked := public.mask_sensitive_contact_text(new.body_masked);

  v_recipient := case when new.sender_id = v_loan.lender_id then v_loan.borrower_id else v_loan.lender_id end;
  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_recipient,
    'loan_message',
    'New message on "' || v_loan.item_title || '"',
    left(new.body_masked, 120),
    'loan',
    v_loan.id
  );

  return new;
end;
$$;

drop trigger if exists trg_guard_and_mask_loan_message on public.loan_messages;
create trigger trg_guard_and_mask_loan_message
  before insert on public.loan_messages
  for each row
  execute function public.guard_and_mask_loan_message();

-- ----------------------------------------------------------------------------
-- 3. Reports Table + Rate Limit Guard
-- ----------------------------------------------------------------------------
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('user', 'listing', 'loan')),
  target_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 120),
  details text not null default '' check (char_length(details) <= 600),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  admin_note text,
  resolved_by uuid references public.profiles(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_reports_status_created on public.reports(status, created_at desc);

create or replace function public.guard_report_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recent_count integer;
begin
  select count(*)::integer into v_recent_count
  from public.reports
  where reporter_id = new.reporter_id
    and created_at >= now() - interval '1 hour';

  if v_recent_count >= 5 then
    raise exception 'Report rate limit reached (max 5 reports per hour).' using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_report_rate_limit on public.reports;
create trigger trg_guard_report_rate_limit
  before insert on public.reports
  for each row
  execute function public.guard_report_rate_limit();

-- ----------------------------------------------------------------------------
-- 4. Admin Moderation RPCs
-- ----------------------------------------------------------------------------
create or replace function public.admin_resolve_report(
  p_report_id uuid,
  p_status text,
  p_admin_note text default ''
)
returns public.reports
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report public.reports;
begin
  if not public.is_admin() then
    raise exception 'Admin access required.' using errcode = 'insufficient_privilege';
  end if;

  if p_status not in ('resolved', 'dismissed') then
    raise exception 'Status must be resolved or dismissed.' using errcode = 'check_violation';
  end if;

  update public.reports
  set status = p_status,
      admin_note = nullif(btrim(coalesce(p_admin_note, '')), ''),
      resolved_by = auth.uid(),
      resolved_at = now()
  where id = p_report_id
  returning * into v_report;

  if not found then
    raise exception 'Report not found.' using errcode = 'no_data_found';
  end if;

  return v_report;
end;
$$;

create or replace function public.admin_set_listing_hidden(
  p_listing_id uuid,
  p_is_hidden boolean
)
returns public.listings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_listing public.listings;
begin
  if not public.is_admin() then
    raise exception 'Admin access required.' using errcode = 'insufficient_privilege';
  end if;

  update public.listings
  set is_hidden = p_is_hidden,
      is_available = case when p_is_hidden then false else is_available end,
      updated_at = now()
  where id = p_listing_id
  returning * into v_listing;

  if not found then
    raise exception 'Listing not found.' using errcode = 'no_data_found';
  end if;

  return v_listing;
end;
$$;

create or replace function public.admin_set_user_suspended(
  p_user_id uuid,
  p_is_suspended boolean
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
begin
  if not public.is_admin() then
    raise exception 'Admin access required.' using errcode = 'insufficient_privilege';
  end if;

  if p_user_id = auth.uid() then
    raise exception 'You cannot suspend your own admin account.' using errcode = 'check_violation';
  end if;

  update public.profiles
  set is_suspended = p_is_suspended,
      updated_at = now()
  where id = p_user_id
  returning * into v_profile;

  if not found then
    raise exception 'User profile not found.' using errcode = 'no_data_found';
  end if;

  return v_profile;
end;
$$;

grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated;
grant execute on function public.admin_set_listing_hidden(uuid, boolean) to authenticated;
grant execute on function public.admin_set_user_suspended(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. RLS Policies for blocks, loan_messages, reports
-- ----------------------------------------------------------------------------
alter table public.blocks enable row level security;
alter table public.loan_messages enable row level security;
alter table public.reports enable row level security;

drop policy if exists "Users read own blocks or admin reads all" on public.blocks;
create policy "Users read own blocks or admin reads all"
  on public.blocks for select
  to authenticated
  using (blocker_id = auth.uid() or public.is_admin());

drop policy if exists "Users create own blocks" on public.blocks;
create policy "Users create own blocks"
  on public.blocks for insert
  to authenticated
  with check (blocker_id = auth.uid() and public.is_verified_campus_user());

drop policy if exists "Users delete own blocks" on public.blocks;
create policy "Users delete own blocks"
  on public.blocks for delete
  to authenticated
  using (blocker_id = auth.uid() and public.is_verified_campus_user());

drop policy if exists "Loan participants or admins read chat" on public.loan_messages;
create policy "Loan participants or admins read chat"
  on public.loan_messages for select
  to authenticated
  using (
    public.is_verified_campus_user()
    and (
      public.is_admin()
      or exists (
        select 1 from public.loans l
        where l.id = loan_id
          and l.status in ('accepted', 'handed_over', 'overdue', 'disputed', 'returned')
          and (l.lender_id = auth.uid() or l.borrower_id = auth.uid())
      )
    )
  );

drop policy if exists "Loan participants send chat messages" on public.loan_messages;
create policy "Loan participants send chat messages"
  on public.loan_messages for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_verified_campus_user()
    and exists (
      select 1 from public.loans l
      where l.id = loan_id
        and l.status in ('accepted', 'handed_over', 'overdue', 'disputed')
        and (l.lender_id = auth.uid() or l.borrower_id = auth.uid())
    )
  );

drop policy if exists "Users read own reports or admins read all" on public.reports;
create policy "Users read own reports or admins read all"
  on public.reports for select
  to authenticated
  using (reporter_id = auth.uid() or public.is_admin());

drop policy if exists "Verified users submit reports" on public.reports;
create policy "Verified users submit reports"
  on public.reports for insert
  to authenticated
  with check (reporter_id = auth.uid() and public.is_verified_campus_user());

-- Realtime for loan chat
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'loan_messages'
    ) then
      alter publication supabase_realtime add table public.loan_messages;
    end if;
  end if;
end
$$;
