-- ============================================================================
-- PU Padosi - Phase 1: Auth, Domain Lock, Profiles, Config Tables & Starter Karma
-- ============================================================================
-- Run in Supabase SQL Editor or via `supabase db push`.
-- Enforces @poornima.edu.in domain lock at Auth trigger + Table Constraints + RLS.

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Domain Validation Helper (Layer 2 & 3 Shared Logic)
-- ----------------------------------------------------------------------------
create or replace function public.is_allowed_campus_email(email_input text)
returns boolean
language sql
immutable
as $$
  select lower(btrim(coalesce(email_input, ''))) ~ '^[^\s@]+@poornima\.edu\.in$';
$$;

-- ----------------------------------------------------------------------------
-- 2. Config Tables (Zones, Departments, Meetup Points)
-- ----------------------------------------------------------------------------
create table if not exists public.zones (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  faculty text not null,
  program text not null,
  label text not null unique,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.meetup_points (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3. Profiles Table (Private fields isolated via RLS; Public projection via view)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique check (public.is_allowed_campus_email(email)),
  display_name text,
  role text not null default 'student' check (role in ('student', 'admin')),
  year_label text check (year_label in ('1st Year', '2nd Year', '3rd Year', '4th Year', 'PG / PhD')),
  admission_year integer check (admission_year between 2010 and 2100),
  zone_id uuid references public.zones(id),
  department_id uuid references public.departments(id),
  room_number text, -- PRIVATE: never shown to other students
  is_adult_confirmed boolean not null default false,
  terms_accepted_at timestamptz,
  onboarding_completed boolean not null default false,
  is_suspended boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_onboarded_fields_check check (
    not onboarding_completed
    or (
      display_name is not null
      and char_length(btrim(display_name)) between 2 and 60
      and year_label is not null
      and zone_id is not null
      and department_id is not null
      and is_adult_confirmed = true
      and terms_accepted_at is not null
    )
  )
);

-- ----------------------------------------------------------------------------
-- 4. Append-Only Karma Ledger (Clients can NEVER write directly)
-- ----------------------------------------------------------------------------
create table if not exists public.karma_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  delta integer not null,
  reason_code text not null,
  description text not null,
  ref_type text,
  ref_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_karma_ledger_user_id on public.karma_ledger(user_id);

-- Guarantee starter +50 Karma can only ever be awarded once per user
create unique index if not exists uq_karma_starter_bonus
  on public.karma_ledger(user_id, reason_code)
  where reason_code = 'starter_bonus';

-- ----------------------------------------------------------------------------
-- 5. RLS Helper Functions (SECURITY DEFINER to avoid recursive RLS evaluation)
-- ----------------------------------------------------------------------------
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
    where p.id = auth.uid()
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
    where p.id = auth.uid()
      and public.is_allowed_campus_email(p.email)
      and p.role = 'admin'
      and p.deleted_at is null
      and p.is_suspended = false
  );
$$;

-- ----------------------------------------------------------------------------
-- 6. Auth Triggers: Enforce @poornima.edu.in & Auto-Provision Profile
-- ----------------------------------------------------------------------------
create or replace function public.enforce_campus_email_before_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_email text;
begin
  normalized_email := lower(btrim(coalesce(new.email, '')));
  if not public.is_allowed_campus_email(normalized_email) then
    raise exception 'Only @poornima.edu.in university email addresses are allowed on PU Padosi.'
      using errcode = 'check_violation';
  end if;
  new.email := normalized_email;
  return new;
end;
$$;

drop trigger if exists trg_enforce_campus_email on auth.users;
create trigger trg_enforce_campus_email
  before insert or update of email on auth.users
  for each row
  execute function public.enforce_campus_email_before_auth_user();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_email text;
  assigned_role text;
begin
  normalized_email := lower(btrim(new.email));

  -- Fresh deployments assign administrator roles through the local admin seed script.
  assigned_role := 'student';

  insert into public.profiles (id, email, role)
  values (new.id, normalized_email, assigned_role)
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now();

  return new;
end;
$$;

drop trigger if exists trg_on_auth_user_created on auth.users;
create trigger trg_on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_auth_user();

-- Guard against privilege escalation via direct client table updates
create or replace function public.guard_profile_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin_caller boolean;
  is_onboarding_rpc boolean;
begin
  is_admin_caller := public.is_admin();
  is_onboarding_rpc := (current_setting('app.onboarding_rpc', true) = 'on');

  if not is_admin_caller and auth.uid() is not null then
    if new.role is distinct from old.role then
      raise exception 'Only admins may change user roles.' using errcode = 'insufficient_privilege';
    end if;
    if new.email is distinct from old.email then
      raise exception 'Email cannot be changed directly.' using errcode = 'insufficient_privilege';
    end if;
    if new.is_suspended is distinct from old.is_suspended then
      raise exception 'Only admins may change suspension status.' using errcode = 'insufficient_privilege';
    end if;
    if new.deleted_at is distinct from old.deleted_at then
      raise exception 'Use the account deletion workflow.' using errcode = 'insufficient_privilege';
    end if;
    if (new.onboarding_completed is distinct from old.onboarding_completed) and not is_onboarding_rpc then
      raise exception 'Complete onboarding via complete_onboarding RPC.' using errcode = 'insufficient_privilege';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_updates on public.profiles;
create trigger trg_guard_profile_updates
  before update on public.profiles
  for each row
  execute function public.guard_profile_updates();

-- ----------------------------------------------------------------------------
-- 7. Onboarding RPC (Updates Profile + Credits +50 Starter Karma Atomically)
-- ----------------------------------------------------------------------------
create or replace function public.complete_onboarding(
  p_display_name text,
  p_year_label text,
  p_admission_year integer,
  p_zone_id uuid,
  p_department_id uuid,
  p_room_number text default null,
  p_is_adult_confirmed boolean default false,
  p_terms_accepted boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_name text := btrim(coalesce(p_display_name, ''));
  v_clean_room text := nullif(btrim(coalesce(p_room_number, '')), '');
  v_profile public.profiles;
  v_karma integer;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified @poornima.edu.in authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 60 then
    raise exception 'Display name must be between 2 and 60 characters.' using errcode = 'check_violation';
  end if;

  if p_year_label not in ('1st Year', '2nd Year', '3rd Year', '4th Year', 'PG / PhD') then
    raise exception 'Invalid year selection.' using errcode = 'check_violation';
  end if;

  if not p_is_adult_confirmed or not p_terms_accepted then
    raise exception '18+ confirmation and Terms/Privacy acceptance are required.' using errcode = 'check_violation';
  end if;

  if not exists (select 1 from public.zones where id = p_zone_id and is_active = true) then
    raise exception 'Selected living zone is invalid or inactive.' using errcode = 'check_violation';
  end if;

  if not exists (select 1 from public.departments where id = p_department_id and is_active = true) then
    raise exception 'Selected department is invalid or inactive.' using errcode = 'check_violation';
  end if;

  perform set_config('app.onboarding_rpc', 'on', true);

  update public.profiles
  set display_name = v_clean_name,
      year_label = p_year_label,
      admission_year = p_admission_year,
      zone_id = p_zone_id,
      department_id = p_department_id,
      room_number = v_clean_room,
      is_adult_confirmed = true,
      terms_accepted_at = coalesce(terms_accepted_at, now()),
      onboarding_completed = true
  where id = v_uid
  returning * into v_profile;

  insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
  values (
    v_uid,
    50,
    'starter_bonus',
    'Welcome to PU Padosi! Starter campus trust credits.',
    'profile',
    v_uid
  )
  on conflict (user_id, reason_code) where reason_code = 'starter_bonus'
  do nothing;

  select coalesce(sum(delta), 0)::integer
  into v_karma
  from public.karma_ledger
  where user_id = v_uid;

  return jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'karma_balance', v_karma
  );
end;
$$;

grant execute on function public.complete_onboarding(text, text, integer, uuid, uuid, text, boolean, boolean) to authenticated;

-- Helper RPC for current user's Karma balance
create or replace function public.get_my_karma_balance()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(delta), 0)::integer
  from public.karma_ledger
  where user_id = auth.uid();
$$;

grant execute on function public.get_my_karma_balance() to authenticated;

-- ----------------------------------------------------------------------------
-- 8. Public Profile Projection (Never exposes email, room_number, or flags)
-- ----------------------------------------------------------------------------
do $$
begin
  -- Guard view creation so re-running 0001 on a DB that already applied 0011+ (avatar_path) does not hit ERROR 42P16
  if to_regclass('public.public_profiles') is null then
    execute $v$
      create view public.public_profiles
      with (security_invoker = true) as
      select
        p.id,
        p.display_name,
        p.year_label,
        p.department_id,
        p.zone_id,
        p.onboarding_completed,
        p.created_at,
        coalesce((
          select sum(k.delta)::integer
          from public.karma_ledger k
          where k.user_id = p.id
        ), 0) as karma_balance
      from public.profiles p
      where p.onboarding_completed = true
        and p.deleted_at is null
        and p.is_suspended = false
        and public.is_verified_campus_user()
    $v$;
  end if;
end $$;

revoke all on public.public_profiles from public, anon;
grant select on public.public_profiles to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Row Level Security (RLS) Policies on Every Table
-- ----------------------------------------------------------------------------
alter table public.zones enable row level security;
alter table public.departments enable row level security;
alter table public.meetup_points enable row level security;
alter table public.profiles enable row level security;
alter table public.karma_ledger enable row level security;

-- Config tables: verified campus users can read active rows; admins manage all rows
drop policy if exists "Verified users read active zones" on public.zones;
create policy "Verified users read active zones"
  on public.zones for select
  to authenticated
  using ((is_active = true and public.is_verified_campus_user()) or public.is_admin());

drop policy if exists "Admins manage zones" on public.zones;
create policy "Admins manage zones"
  on public.zones for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "Verified users read active departments" on public.departments;
create policy "Verified users read active departments"
  on public.departments for select
  to authenticated
  using ((is_active = true and public.is_verified_campus_user()) or public.is_admin());

drop policy if exists "Admins manage departments" on public.departments;
create policy "Admins manage departments"
  on public.departments for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "Verified users read active meetup points" on public.meetup_points;
create policy "Verified users read active meetup points"
  on public.meetup_points for select
  to authenticated
  using ((is_active = true and public.is_verified_campus_user()) or public.is_admin());

drop policy if exists "Admins manage meetup points" on public.meetup_points;
create policy "Admins manage meetup points"
  on public.meetup_points for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Profiles: strict owner-only OR admin access
drop policy if exists "Users read own profile or admin reads all" on public.profiles;
create policy "Users read own profile or admin reads all"
  on public.profiles for select
  to authenticated
  using (
    (id = auth.uid() and public.is_allowed_campus_email(email) and deleted_at is null)
    or public.is_admin()
  );

drop policy if exists "Users update own profile or admin updates all" on public.profiles;
create policy "Users update own profile or admin updates all"
  on public.profiles for update
  to authenticated
  using (
    (id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  )
  with check (
    (id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  );

-- Karma Ledger: strictly read-only for owner or admin; zero client insert/update/delete
drop policy if exists "Users read own karma ledger or admin reads all" on public.karma_ledger;
create policy "Users read own karma ledger or admin reads all"
  on public.karma_ledger for select
  to authenticated
  using (
    (user_id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  );
