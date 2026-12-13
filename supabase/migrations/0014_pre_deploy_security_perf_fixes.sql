-- ============================================================================
-- PU Padosi - Migration 0014: Pre-Deploy Security & Performance Advisor Fixes
-- ============================================================================
-- 1. Tightens campus email regex (blocks +aliases, ? queries, whitespace, '..')
-- 2. Sets immutable `search_path = public` on all helper/trigger functions
-- 3. Converts `public.public_profiles` to `WITH (security_invoker = true)`
--    backed by a verified-campus-only SECURITY DEFINER function
-- 4. Rewrites RLS policies to use `(select auth.uid())` so Postgres uses InitPlan
-- 5. Adds composite & partial indexes for frequent feeds, loans & unread queries
-- 6. Extends `delete_my_account()` to clear `avatar_path`, `photo_paths` and
--    redact historical `loan_messages` sent by the deleted account
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Harden Email Validation & Lock Function search_path
-- ----------------------------------------------------------------------------
create or replace function public.is_allowed_campus_email(email_input text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select
    lower(btrim(coalesce(email_input, ''))) ~ '^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?@poornima\.edu\.in$'
    and position('..' in lower(btrim(coalesce(email_input, '')))) = 0;
$$;

do $$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'public.contains_prohibited_item_terms(text, text)',
    'public.mask_sensitive_contact_text(text)',
    'public.is_valid_handover_photo_path(uuid, text, text)',
    'public.prevent_row_mutation()',
    'public.guard_sanctions_writes()',
    'public.checklist_covers_snapshot(jsonb, jsonb)'
  ]
  loop
    if to_regprocedure(v_sig) is not null then
      execute format('alter function %s set search_path = public', v_sig);
    end if;
  end loop;
end
$$;

create or replace function public.is_verified_campus_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and public.is_allowed_campus_email(p.email)
      and p.deleted_at is null
      and p.is_suspended = false
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and public.is_allowed_campus_email(p.email)
      and p.role = 'admin'
      and p.deleted_at is null
      and p.is_suspended = false
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. Security Invoker `public_profiles` View (Resolves Security Advisor Error)
-- ----------------------------------------------------------------------------
create or replace function public.get_safe_public_profiles()
returns table (
  id uuid,
  display_name text,
  year_label text,
  department_id uuid,
  zone_id uuid,
  onboarding_completed boolean,
  created_at timestamptz,
  karma_balance integer,
  avatar_path text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.display_name,
    p.year_label,
    p.department_id,
    p.zone_id,
    p.onboarding_completed,
    p.created_at,
    coalesce((
      select b.total_karma
      from public.compute_user_karma_breakdown(p.id) b
    ), 0)::integer as karma_balance,
    p.avatar_path
  from public.profiles p
  where p.onboarding_completed = true
    and p.deleted_at is null
    and p.is_suspended = false
    and public.is_verified_campus_user();
$$;

revoke all on function public.get_safe_public_profiles() from public, anon;
grant execute on function public.get_safe_public_profiles() to authenticated;

create or replace view public.public_profiles
with (security_invoker = true) as
select
  id,
  display_name,
  year_label,
  department_id,
  zone_id,
  onboarding_completed,
  created_at,
  karma_balance,
  avatar_path
from public.get_safe_public_profiles();

revoke all on public.public_profiles from public, anon;
grant select on public.public_profiles to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Auth RLS Initialization Plan Fixes (`(select auth.uid())` in policies)
-- ----------------------------------------------------------------------------

-- public.profiles
drop policy if exists "Users read own profile or admin reads all" on public.profiles;
create policy "Users read own profile or admin reads all"
  on public.profiles for select
  to authenticated
  using (
    (id = (select auth.uid()) and public.is_allowed_campus_email(email) and deleted_at is null)
    or (select public.is_admin())
  );

drop policy if exists "Users update own profile or admin updates all" on public.profiles;
create policy "Users update own profile or admin updates all"
  on public.profiles for update
  to authenticated
  using (
    (id = (select auth.uid()) and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  )
  with check (
    (id = (select auth.uid()) and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

-- public.karma_ledger
drop policy if exists "Users read own karma ledger or admin reads all" on public.karma_ledger;
create policy "Users read own karma ledger or admin reads all"
  on public.karma_ledger for select
  to authenticated
  using (
    (user_id = (select auth.uid()) and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

-- public.listings
drop policy if exists "Verified users read visible listings" on public.listings;
create policy "Verified users read visible listings"
  on public.listings for select
  to authenticated
  using (
    (select public.is_verified_campus_user())
    and deleted_at is null
    and (is_hidden = false or owner_id = (select auth.uid()) or (select public.is_admin()))
  );

drop policy if exists "Onboarded users create own listings" on public.listings;
create policy "Onboarded users create own listings"
  on public.listings for insert
  to authenticated
  with check (
    (select public.is_verified_campus_user())
    and owner_id = (select auth.uid())
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.onboarding_completed = true
    )
  );

drop policy if exists "Owners or admins update listings" on public.listings;
create policy "Owners or admins update listings"
  on public.listings for update
  to authenticated
  using (
    (owner_id = (select auth.uid()) and (select public.is_verified_campus_user()) and deleted_at is null)
    or (select public.is_admin())
  )
  with check (
    (owner_id = (select auth.uid()) and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

drop policy if exists "Owners or admins delete listings" on public.listings;
create policy "Owners or admins delete listings"
  on public.listings for delete
  to authenticated
  using (
    (owner_id = (select auth.uid()) and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

-- public.wishlists
drop policy if exists "Users read own wishlists" on public.wishlists;
create policy "Users read own wishlists"
  on public.wishlists for select
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_verified_campus_user()));

drop policy if exists "Users add own wishlists" on public.wishlists;
create policy "Users add own wishlists"
  on public.wishlists for insert
  to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_verified_campus_user()));

drop policy if exists "Users remove own wishlists" on public.wishlists;
create policy "Users remove own wishlists"
  on public.wishlists for delete
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_verified_campus_user()));

-- public.borrow_requests
drop policy if exists "Onboarded users create own requests" on public.borrow_requests;
create policy "Onboarded users create own requests"
  on public.borrow_requests for insert
  to authenticated
  with check (
    (select public.is_verified_campus_user())
    and borrower_id = (select auth.uid())
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.onboarding_completed = true
    )
  );

drop policy if exists "Borrowers or admins update requests" on public.borrow_requests;
create policy "Borrowers or admins update requests"
  on public.borrow_requests for update
  to authenticated
  using (
    (borrower_id = (select auth.uid()) and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  )
  with check (
    (borrower_id = (select auth.uid()) and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

drop policy if exists "Borrowers or admins delete requests" on public.borrow_requests;
create policy "Borrowers or admins delete requests"
  on public.borrow_requests for delete
  to authenticated
  using (
    (borrower_id = (select auth.uid()) and status = 'open' and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

-- public.request_offers
drop policy if exists "Participants read request offers" on public.request_offers;
create policy "Participants read request offers"
  on public.request_offers for select
  to authenticated
  using (
    (select public.is_verified_campus_user())
    and (
      lender_id = (select auth.uid())
      or exists (
        select 1
        from public.borrow_requests r
        where r.id = request_id
          and r.borrower_id = (select auth.uid())
      )
      or (select public.is_admin())
    )
  );

drop policy if exists "Verified users create offer on open requests" on public.request_offers;
create policy "Verified users create offer on open requests"
  on public.request_offers for insert
  to authenticated
  with check (
    (select public.is_verified_campus_user())
    and lender_id = (select auth.uid())
    and (
      listing_id is null
      or exists (
        select 1
        from public.listings l
        where l.id = listing_id
          and l.owner_id = (select auth.uid())
          and l.deleted_at is null
          and l.is_hidden = false
      )
    )
    and exists (
      select 1
      from public.borrow_requests r
      where r.id = request_id
        and r.status = 'open'
        and r.borrower_id <> (select auth.uid())
        and not public.is_blocked_between(r.borrower_id, (select auth.uid()))
    )
  );

drop policy if exists "Lenders withdraw own pending offers or admin updates" on public.request_offers;
create policy "Lenders withdraw own pending offers or admin updates"
  on public.request_offers for update
  to authenticated
  using (
    (lender_id = (select auth.uid()) and status = 'pending' and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  )
  with check (
    (lender_id = (select auth.uid()) and status = 'withdrawn' and (select public.is_verified_campus_user()))
    or (select public.is_admin())
  );

-- public.loans
drop policy if exists "Participants or admins read loans" on public.loans;
create policy "Participants or admins read loans"
  on public.loans for select
  to authenticated
  using (
    (select public.is_verified_campus_user())
    and (
      lender_id = (select auth.uid())
      or borrower_id = (select auth.uid())
      or (select public.is_admin())
    )
  );

-- public.handovers
drop policy if exists "Participants or admins read handovers" on public.handovers;
create policy "Participants or admins read handovers"
  on public.handovers for select
  to authenticated
  using (
    (select public.is_verified_campus_user())
    and (
      exists (
        select 1
        from public.loans l
        where l.id = loan_id
          and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
      )
      or (select public.is_admin())
    )
  );

-- public.notifications
drop policy if exists "Users read own notifications" on public.notifications;
create policy "Users read own notifications"
  on public.notifications for select
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_verified_campus_user()));

drop policy if exists "Users mark own notifications read" on public.notifications;
create policy "Users mark own notifications read"
  on public.notifications for update
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_verified_campus_user()))
  with check (user_id = (select auth.uid()) and (select public.is_verified_campus_user()));

-- public.blocks
drop policy if exists "Users read own blocks or admin reads all" on public.blocks;
create policy "Users read own blocks or admin reads all"
  on public.blocks for select
  to authenticated
  using (blocker_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "Users create own blocks" on public.blocks;
create policy "Users create own blocks"
  on public.blocks for insert
  to authenticated
  with check (blocker_id = (select auth.uid()) and (select public.is_verified_campus_user()));

drop policy if exists "Users delete own blocks" on public.blocks;
create policy "Users delete own blocks"
  on public.blocks for delete
  to authenticated
  using (blocker_id = (select auth.uid()) and (select public.is_verified_campus_user()));

-- public.loan_messages
drop policy if exists "Loan participants or admins read chat" on public.loan_messages;
create policy "Loan participants or admins read chat"
  on public.loan_messages for select
  to authenticated
  using (
    (select public.is_verified_campus_user())
    and (
      (select public.is_admin())
      or exists (
        select 1
        from public.loans l
        where l.id = loan_id
          and l.status in ('accepted', 'handed_over', 'overdue', 'disputed', 'returned')
          and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
      )
    )
  );

drop policy if exists "Loan participants send chat messages" on public.loan_messages;
create policy "Loan participants send chat messages"
  on public.loan_messages for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select public.is_verified_campus_user())
    and exists (
      select 1
      from public.loans l
      where l.id = loan_id
        and l.status in ('accepted', 'handed_over', 'overdue', 'disputed')
        and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
    )
  );

-- public.reports
drop policy if exists "Users read own reports or admins read all" on public.reports;
create policy "Users read own reports or admins read all"
  on public.reports for select
  to authenticated
  using (reporter_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "Verified users submit reports" on public.reports;
create policy "Verified users submit reports"
  on public.reports for insert
  to authenticated
  with check (reporter_id = (select auth.uid()) and (select public.is_verified_campus_user()));

-- public.loan_events / public.sanctions / public.loan_checkins (applied conditionally if 0012/0013 exist)
do $$
begin
  if to_regclass('public.loan_events') is not null then
    execute 'drop policy if exists "Loan participants or admins read loan events" on public.loan_events';
    execute $pol$
      create policy "Loan participants or admins read loan events"
        on public.loan_events for select
        to authenticated
        using (
          (select public.is_verified_campus_user())
          and (
            (select public.is_admin())
            or exists (
              select 1
              from public.loans l
              where l.id = loan_id
                and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
            )
          )
        )
    $pol$;
  end if;

  if to_regclass('public.sanctions') is not null then
    execute 'drop policy if exists "Users read own sanctions or admin reads all" on public.sanctions';
    execute $pol$
      create policy "Users read own sanctions or admin reads all"
        on public.sanctions for select
        to authenticated
        using (
          (user_id = (select auth.uid()) and (select public.is_verified_campus_user()))
          or (select public.is_admin())
        )
    $pol$;
  end if;

  if to_regclass('public.loan_checkins') is not null then
    execute 'drop policy if exists "Loan participants or admins read checkins" on public.loan_checkins';
    execute $pol$
      create policy "Loan participants or admins read checkins"
        on public.loan_checkins for select
        to authenticated
        using (
          (select public.is_verified_campus_user())
          and (
            (select public.is_admin())
            or exists (
              select 1
              from public.loans l
              where l.id = loan_id
                and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
            )
          )
        )
    $pol$;
  end if;
end
$$;

-- storage.objects policies (InitPlan optimized)
drop policy if exists "Campus users view listing photos" on storage.objects;
create policy "Campus users view listing photos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'listing-photos'
    and (select public.is_verified_campus_user())
    and (
      (select public.is_admin())
      or (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (
        select 1
        from public.listings l
        where l.deleted_at is null
          and l.is_hidden = false
          and name = any(l.photo_paths)
      )
    )
  );

drop policy if exists "Users upload own listing photos" on storage.objects;
create policy "Users upload own listing photos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'listing-photos'
    and (select public.is_verified_campus_user())
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users delete own listing photos or admin" on storage.objects;
create policy "Users delete own listing photos or admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'listing-photos'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
    )
  );

drop policy if exists "Loan participants read handover photos" on storage.objects;
create policy "Loan participants read handover photos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'handover-photos'
    and (select public.is_verified_campus_user())
    and (
      (select public.is_admin())
      or exists (
        select 1
        from public.loans l
        where l.id::text = (storage.foldername(name))[1]
          and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
      )
    )
  );

drop policy if exists "Loan participants upload handover photos" on storage.objects;
create policy "Loan participants upload handover photos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'handover-photos'
    and (select public.is_verified_campus_user())
    and exists (
      select 1
      from public.loans l
      where l.id::text = (storage.foldername(name))[1]
        and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
    )
  );

drop policy if exists "Users upload own jpg/png avatar" on storage.objects;
create policy "Users upload own jpg/png avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatar-photos'
    and (select public.is_verified_campus_user())
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ ('^' || (select auth.uid())::text || '/avatar-[0-9]+-[a-zA-Z0-9_-]+\.(jpg|jpeg|png)$')
  );

drop policy if exists "Users delete own avatar or admin" on storage.objects;
create policy "Users delete own avatar or admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatar-photos'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Missing Performance Indexes for Frequent Filters & Subqueries
-- ----------------------------------------------------------------------------
create index if not exists idx_listings_active_feed
  on public.listings(created_at desc)
  where deleted_at is null and is_hidden = false and is_available = true;

create index if not exists idx_borrow_requests_open_created
  on public.borrow_requests(created_at desc)
  where status = 'open';

create index if not exists idx_notifications_user_unread
  on public.notifications(user_id, created_at desc)
  where read_at is null;

create index if not exists idx_loans_lender_status
  on public.loans(lender_id, status);

create index if not exists idx_loans_borrower_status
  on public.loans(borrower_id, status);

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'karma_ledger'
      and column_name = 'hold_group_id'
  ) then
    execute 'create index if not exists idx_karma_ledger_user_type_hold on public.karma_ledger(user_id, entry_type, hold_group_id)';
  end if;
end
$$;

create index if not exists idx_reports_reporter_created
  on public.reports(reporter_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 5. Complete DPDP Account Deletion (Clears avatar_path, listing photos & chats)
-- ----------------------------------------------------------------------------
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
      photo_paths = '{}'::text[],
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

  -- Redact chat messages sent by the deleted account while preserving timeline integrity
  update public.loan_messages
  set body_masked = '[Message removed after account deletion]'
  where sender_id = v_uid;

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
      avatar_path = null,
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
