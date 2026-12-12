-- ============================================================================
-- PU Padosi - Phase 5: Karma Ledger Triggers, 7-Day Clawback, Badges & Leaderboard
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Badges & Streak State Tables
-- ----------------------------------------------------------------------------
create table if not exists public.user_badges (
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_code text not null check (
    badge_code in ('first_lend', 'trusted_lender', 'top_contributor')
  ),
  awarded_at timestamptz not null default now(),
  meta jsonb not null default '{}'::jsonb,
  primary key (user_id, badge_code)
);

-- Deduplicate per-loan / per-listing ledger mutations
create unique index if not exists uq_karma_ledger_ref_action
  on public.karma_ledger(user_id, reason_code, ref_id)
  where ref_id is not null;

-- Track dispute fault for Trusted Lender eligibility (0 disputes ruled against user)
alter table public.loans
  add column if not exists dispute_fault_user_id uuid references public.profiles(id);

-- ----------------------------------------------------------------------------
-- 2. First 2 Listings (+25 each, lifetime cap 2) & 7-Day Unlent Clawback (-25)
-- ----------------------------------------------------------------------------
create or replace function public.handle_listing_karma_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_awarded_count integer;
begin
  select count(*)::integer
  into v_awarded_count
  from public.karma_ledger
  where user_id = new.owner_id
    and reason_code = 'listing_bonus';

  if v_awarded_count < 2 then
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      new.owner_id,
      25,
      'listing_bonus',
      'Listed an item to share with your campus ("' || new.title || '").',
      'listing',
      new.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_listing_karma_insert on public.listings;
create trigger trg_listing_karma_insert
  after insert on public.listings
  for each row
  execute function public.handle_listing_karma_insert();

create or replace function public.handle_listing_karma_clawback()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_soft_delete boolean := false;
  v_had_bonus boolean := false;
  v_was_lent boolean := false;
begin
  if tg_op = 'DELETE' then
    v_is_soft_delete := (old.deleted_at is null);
  elsif tg_op = 'UPDATE' then
    v_is_soft_delete := (old.deleted_at is null and new.deleted_at is not null);
  end if;

  if not v_is_soft_delete then
    return coalesce(new, old);
  end if;

  select exists (
    select 1 from public.karma_ledger
    where user_id = old.owner_id
      and reason_code = 'listing_bonus'
      and ref_id = old.id
  ) into v_had_bonus;

  if not v_had_bonus then
    return coalesce(new, old);
  end if;

  -- Check if deleted within 7 days of creation
  if now() - old.created_at < interval '7 days' then
    select exists (
      select 1 from public.loans
      where listing_id = old.id
        and status in ('handed_over', 'returned', 'overdue', 'disputed')
    ) into v_was_lent;

    if not v_was_lent then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        old.owner_id,
        -25,
        'listing_bonus_reversed',
        'Listing "' || old.title || '" deleted within 7 days without being lent.',
        'listing',
        old.id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_listing_karma_clawback_update on public.listings;
create trigger trg_listing_karma_clawback_update
  after update of deleted_at on public.listings
  for each row
  execute function public.handle_listing_karma_clawback();

drop trigger if exists trg_listing_karma_clawback_delete on public.listings;
create trigger trg_listing_karma_clawback_delete
  before delete on public.listings
  for each row
  execute function public.handle_listing_karma_clawback();

-- ----------------------------------------------------------------------------
-- 3. Loan Return Karma (+10 Lender, +5 On-Time / -5 Late Borrower) & Badges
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
begin
  if new.status <> 'returned' or old.status not in ('handed_over', 'overdue') then
    return new;
  end if;

  -- Lender: +10 for completed lend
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

  -- Borrower: +5 if returned on or before due_at, -5 if late
  v_is_on_time := (coalesce(new.returned_at, now()) <= new.due_at);

  if v_is_on_time then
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
  else
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      new.borrower_id,
      -5,
      'late_return',
      'Late return of "' || new.item_title || '".',
      'loan',
      new.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;
  end if;

  -- Award First Lend / Trusted Lender badges to lender
  select count(*)::integer
  into v_lends_completed
  from public.loans
  where lender_id = new.lender_id
    and status = 'returned';

  if v_lends_completed >= 1 then
    insert into public.user_badges (user_id, badge_code, meta)
    values (new.lender_id, 'first_lend', jsonb_build_object('loan_id', new.id))
    on conflict (user_id, badge_code) do nothing;
  end if;

  if v_lends_completed >= 5 then
    select count(*)::integer
    into v_lender_disputes
    from public.loans
    where dispute_fault_user_id = new.lender_id;

    if v_lender_disputes = 0 then
      insert into public.user_badges (user_id, badge_code, meta)
      values (
        new.lender_id,
        'trusted_lender',
        jsonb_build_object('completed_lends', v_lends_completed)
      )
      on conflict (user_id, badge_code) do nothing;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_loan_returned_karma on public.loans;
create trigger trg_loan_returned_karma
  after update of status on public.loans
  for each row
  execute function public.handle_loan_returned_karma();

-- ----------------------------------------------------------------------------
-- 4. Admin Dispute Resolution RPC (-15 Karma against fault party)
-- ----------------------------------------------------------------------------
create or replace function public.resolve_loan_dispute(
  p_loan_id uuid,
  p_fault_party text,
  p_resolution_note text default ''
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans;
  v_fault_user_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can resolve disputes.' using errcode = 'insufficient_privilege';
  end if;

  if p_fault_party not in ('borrower', 'lender', 'none') then
    raise exception 'Fault party must be borrower, lender, or none.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.status <> 'disputed' then
    raise exception 'Only disputed loans can be resolved.' using errcode = 'check_violation';
  end if;

  if p_fault_party = 'borrower' then
    v_fault_user_id := v_loan.borrower_id;
  elsif p_fault_party = 'lender' then
    v_fault_user_id := v_loan.lender_id;
  else
    v_fault_user_id := null;
  end if;

  update public.loans
  set status = 'returned',
      returned_at = coalesce(returned_at, now()),
      dispute_fault_user_id = v_fault_user_id,
      dispute_reason = coalesce(nullif(btrim(p_resolution_note), ''), dispute_reason),
      updated_at = now()
  where id = p_loan_id
  returning * into v_loan;

  if v_loan.listing_id is not null then
    update public.listings set is_available = true, updated_at = now() where id = v_loan.listing_id;
  end if;

  if v_fault_user_id is not null then
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      v_fault_user_id,
      -15,
      'dispute_penalty',
      'Dispute ruled against user on "' || v_loan.item_title || '".',
      'loan',
      v_loan.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;

    -- Revoke Trusted Lender badge if user now has a dispute ruled against them
    delete from public.user_badges
    where user_id = v_fault_user_id and badge_code = 'trusted_lender';
  end if;

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values
    (v_loan.borrower_id, 'dispute_resolved', 'Dispute resolved', 'Admin closed the dispute for "' || v_loan.item_title || '".', 'loan', v_loan.id),
    (v_loan.lender_id, 'dispute_resolved', 'Dispute resolved', 'Admin closed the dispute for "' || v_loan.item_title || '".', 'loan', v_loan.id);

  return v_loan;
end;
$$;

grant execute on function public.resolve_loan_dispute(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. On-Time Streak, Trust Summary & Campus Leaderboard RPCs
-- ----------------------------------------------------------------------------
create or replace function public.compute_on_time_streak(p_user_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_streak integer := 0;
  v_rec record;
begin
  for v_rec in
    select returned_at, due_at
    from public.loans
    where borrower_id = p_user_id
      and status = 'returned'
      and returned_at is not null
    order by returned_at desc
  loop
    if v_rec.returned_at <= v_rec.due_at then
      v_streak := v_streak + 1;
    else
      exit;
    end if;
  end loop;

  return v_streak;
end;
$$;

create or replace function public.get_my_trust_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_karma integer := 0;
  v_karma_30d integer := 0;
  v_loans_given integer := 0;
  v_loans_taken integer := 0;
  v_active_listings integer := 0;
  v_streak integer := 0;
  v_badges text[] := '{}';
  v_is_top_10 boolean := false;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  select coalesce(sum(delta), 0)::integer
  into v_karma
  from public.karma_ledger
  where user_id = v_uid;

  select coalesce(sum(delta), 0)::integer
  into v_karma_30d
  from public.karma_ledger
  where user_id = v_uid
    and created_at >= now() - interval '30 days';

  select count(*)::integer
  into v_loans_given
  from public.loans
  where lender_id = v_uid and status = 'returned';

  select count(*)::integer
  into v_loans_taken
  from public.loans
  where borrower_id = v_uid and status in ('handed_over', 'overdue', 'returned');

  select count(*)::integer
  into v_active_listings
  from public.listings
  where owner_id = v_uid and deleted_at is null;

  v_streak := public.compute_on_time_streak(v_uid);

  select coalesce(array_agg(badge_code order by awarded_at), '{}')
  into v_badges
  from public.user_badges
  where user_id = v_uid;

  -- Check if user is in top 10% Karma earned in the last 30 days (minimum > 0)
  with ranked as (
    select
      p.id,
      coalesce((
        select sum(k.delta) from public.karma_ledger k
        where k.user_id = p.id and k.created_at >= now() - interval '30 days'
      ), 0) as score_30d,
      percent_rank() over (
        order by coalesce((
          select sum(k.delta) from public.karma_ledger k
          where k.user_id = p.id and k.created_at >= now() - interval '30 days'
        ), 0) desc
      ) as pct_rank
    from public.profiles p
    where p.onboarding_completed = true and p.deleted_at is null and p.is_suspended = false
  )
  select (score_30d > 0 and pct_rank <= 0.10)
  into v_is_top_10
  from ranked
  where id = v_uid;

  if coalesce(v_is_top_10, false) and not ('top_contributor' = any(v_badges)) then
    v_badges := array_append(v_badges, 'top_contributor');
  end if;

  return jsonb_build_object(
    'karma_balance', v_karma,
    'karma_30d', v_karma_30d,
    'loans_given', v_loans_given,
    'loans_taken', v_loans_taken,
    'lend_borrow_balance', v_loans_given - v_loans_taken,
    'active_listings_count', v_active_listings,
    'on_time_streak', v_streak,
    'badges', to_jsonb(v_badges)
  );
end;
$$;

grant execute on function public.get_my_trust_summary() to authenticated;

create or replace function public.get_campus_leaderboard(p_limit integer default 50)
returns table (
  user_id uuid,
  display_name text,
  year_label text,
  zone_id uuid,
  department_id uuid,
  karma_balance integer,
  karma_30d integer,
  loans_given integer,
  loans_taken integer,
  on_time_streak integer,
  badges text[],
  is_top_contributor boolean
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
  with stats as (
    select
      p.id as uid,
      p.display_name,
      p.year_label,
      p.zone_id,
      p.department_id,
      coalesce((select sum(k.delta)::integer from public.karma_ledger k where k.user_id = p.id), 0) as k_total,
      coalesce((select sum(k.delta)::integer from public.karma_ledger k where k.user_id = p.id and k.created_at >= now() - interval '30 days'), 0) as k_30d,
      (select count(*)::integer from public.loans l where l.lender_id = p.id and l.status = 'returned') as given_cnt,
      (select count(*)::integer from public.loans l where l.borrower_id = p.id and l.status in ('handed_over', 'overdue', 'returned')) as taken_cnt,
      public.compute_on_time_streak(p.id) as streak_cnt,
      coalesce((select array_agg(b.badge_code order by b.awarded_at) from public.user_badges b where b.user_id = p.id), '{}'::text[]) as stored_badges
    from public.profiles p
    where p.onboarding_completed = true
      and p.deleted_at is null
      and p.is_suspended = false
  ),
  ranked as (
    select
      s.*,
      (s.k_30d > 0 and percent_rank() over (order by s.k_30d desc) <= 0.10) as top_10
    from stats s
  )
  select
    r.uid,
    r.display_name,
    r.year_label,
    r.zone_id,
    r.department_id,
    r.k_total,
    r.k_30d,
    r.given_cnt,
    r.taken_cnt,
    r.streak_cnt,
    case
      when r.top_10 and not ('top_contributor' = any(r.stored_badges))
        then array_append(r.stored_badges, 'top_contributor')
      else r.stored_badges
    end as badges,
    r.top_10
  from ranked r
  order by r.k_total desc, r.given_cnt desc, r.uid
  limit least(greatest(p_limit, 1), 100);
end;
$$;

grant execute on function public.get_campus_leaderboard(integer) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. RLS on user_badges (Read-only for verified users; never writable by clients)
-- ----------------------------------------------------------------------------
alter table public.user_badges enable row level security;

drop policy if exists "Verified users read campus badges" on public.user_badges;
create policy "Verified users read campus badges"
  on public.user_badges for select
  to authenticated
  using (public.is_verified_campus_user());
