-- ============================================================================
-- PU Padosi - Phase 2: Listings, Wishlists, Prohibited-Item Guard & Storage
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Prohibited Items Server Check
-- ----------------------------------------------------------------------------
create or replace function public.contains_prohibited_item_terms(
  title_input text,
  description_input text
)
returns boolean
language sql
immutable
as $$
  select lower(coalesce(title_input, '') || ' ' || coalesce(description_input, '')) ~*
    '\y(cash|money|rupees|currency|medicine|medicines|tablet|tablets|capsule|capsules|prescription|antibiotic|painkiller|weapon|weapons|knife|knives|gun|firearm|ammunition|vehicle|vehicles|scooter|scooty|motorcycle|motorbike|car|gas cylinder|lpg|propane|aadhaar|aadhar|pan card|passport|driving license|voter id|identity card|id card)\y';
$$;

-- ----------------------------------------------------------------------------
-- 2. Listings Table
-- ----------------------------------------------------------------------------
create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 80),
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
  description text not null check (char_length(btrim(description)) between 10 and 600),
  condition text not null check (condition in ('Like New', 'Good', 'Fair')),
  photo_paths text[] not null default '{}' check (cardinality(photo_paths) <= 3),
  max_duration_hours integer not null check (max_duration_hours between 1 and 720),
  is_available boolean not null default true,
  is_hidden boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_listings_owner_id on public.listings(owner_id);
create index if not exists idx_listings_category_available
  on public.listings(category, is_available)
  where deleted_at is null and is_hidden = false;

-- Enforce prohibited-item guard & moderation column protection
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

drop trigger if exists trg_guard_listing_writes on public.listings;
create trigger trg_guard_listing_writes
  before insert or update on public.listings
  for each row
  execute function public.guard_listing_writes();

-- ----------------------------------------------------------------------------
-- 3. Wishlists Table
-- ----------------------------------------------------------------------------
create table if not exists public.wishlists (
  user_id uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);

create index if not exists idx_wishlists_listing_id on public.wishlists(listing_id);

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
alter table public.listings enable row level security;
alter table public.wishlists enable row level security;

drop policy if exists "Verified users read visible listings" on public.listings;
create policy "Verified users read visible listings"
  on public.listings for select
  to authenticated
  using (
    public.is_verified_campus_user()
    and deleted_at is null
    and (
      is_hidden = false
      or owner_id = auth.uid()
      or public.is_admin()
    )
  );

drop policy if exists "Onboarded users create own listings" on public.listings;
create policy "Onboarded users create own listings"
  on public.listings for insert
  to authenticated
  with check (
    public.is_verified_campus_user()
    and owner_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.onboarding_completed = true
    )
  );

drop policy if exists "Owners or admins update listings" on public.listings;
create policy "Owners or admins update listings"
  on public.listings for update
  to authenticated
  using (
    (owner_id = auth.uid() and public.is_verified_campus_user() and deleted_at is null)
    or public.is_admin()
  )
  with check (
    (owner_id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  );

drop policy if exists "Owners or admins delete listings" on public.listings;
create policy "Owners or admins delete listings"
  on public.listings for delete
  to authenticated
  using (
    (owner_id = auth.uid() and public.is_verified_campus_user())
    or public.is_admin()
  );

drop policy if exists "Users read own wishlists" on public.wishlists;
create policy "Users read own wishlists"
  on public.wishlists for select
  to authenticated
  using (user_id = auth.uid() and public.is_verified_campus_user());

drop policy if exists "Users add own wishlists" on public.wishlists;
create policy "Users add own wishlists"
  on public.wishlists for insert
  to authenticated
  with check (user_id = auth.uid() and public.is_verified_campus_user());

drop policy if exists "Users remove own wishlists" on public.wishlists;
create policy "Users remove own wishlists"
  on public.wishlists for delete
  to authenticated
  using (user_id = auth.uid() and public.is_verified_campus_user());

-- ----------------------------------------------------------------------------
-- 5. Storage Bucket & Policies for Listing Photos (Private to Campus Users)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'listing-photos',
  'listing-photos',
  false,
  524288,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Campus users view listing photos" on storage.objects;
create policy "Campus users view listing photos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'listing-photos'
    and public.is_verified_campus_user()
  );

drop policy if exists "Users upload own listing photos" on storage.objects;
create policy "Users upload own listing photos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'listing-photos'
    and public.is_verified_campus_user()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users delete own listing photos or admin" on storage.objects;
create policy "Users delete own listing photos or admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'listing-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );
