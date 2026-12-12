-- ============================================================================
-- PU Padosi - Phase 8 Addendum 3: Secure Profile Avatars (JPG / PNG Only)
-- ============================================================================

-- 1. Add avatar_path to profiles & expose safely in public_profiles
alter table public.profiles
  add column if not exists avatar_path text;

create or replace view public.public_profiles as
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
  ), 0) as karma_balance,
  p.avatar_path
from public.profiles p
where p.onboarding_completed = true
  and p.deleted_at is null
  and p.is_suspended = false
  and public.is_verified_campus_user();

revoke all on public.public_profiles from public, anon;
grant select on public.public_profiles to authenticated;

-- 2. Protect avatar_path from arbitrary direct REST writes
create or replace function public.guard_profile_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin_caller boolean;
  is_onboarding_rpc boolean;
  is_avatar_rpc boolean;
begin
  is_admin_caller := public.is_admin();
  is_onboarding_rpc := (current_setting('app.onboarding_rpc', true) = 'on');
  is_avatar_rpc := (current_setting('app.avatar_rpc', true) = 'on');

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
    if (new.avatar_path is distinct from old.avatar_path) and not is_avatar_rpc then
      raise exception 'Update profile picture via update_my_avatar RPC.' using errcode = 'insufficient_privilege';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- 3. Secure RPC to set or clear own avatar_path (JPG / PNG strictly enforced)
create or replace function public.update_my_avatar(p_avatar_path text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := nullif(btrim(coalesce(p_avatar_path, '')), '');
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if v_clean is not null and not (
    v_clean ~ ('^' || v_uid::text || '/avatar-[0-9]+-[a-zA-Z0-9_-]+\.(jpg|jpeg|png)$')
  ) then
    raise exception 'Invalid avatar path. Only JPG or PNG avatars in your own folder are allowed.'
      using errcode = 'check_violation';
  end if;

  perform set_config('app.avatar_rpc', 'on', true);

  update public.profiles
  set avatar_path = v_clean
  where id = v_uid;

  return v_clean;
end;
$$;

grant execute on function public.update_my_avatar(text) to authenticated;

-- 4. Private Storage Bucket: avatar-photos (JPG & PNG ONLY, max 512 KB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatar-photos',
  'avatar-photos',
  false,
  524288,
  array['image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Campus users view avatar photos" on storage.objects;
create policy "Campus users view avatar photos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'avatar-photos'
    and public.is_verified_campus_user()
  );

drop policy if exists "Users upload own jpg/png avatar" on storage.objects;
create policy "Users upload own jpg/png avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatar-photos'
    and public.is_verified_campus_user()
    and (storage.foldername(name))[1] = auth.uid()::text
    and name ~ ('^' || auth.uid()::text || '/avatar-[0-9]+-[a-zA-Z0-9_-]+\.(jpg|jpeg|png)$')
  );

drop policy if exists "Users delete own avatar or admin" on storage.objects;
create policy "Users delete own avatar or admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatar-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );
