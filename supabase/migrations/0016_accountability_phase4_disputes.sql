-- ============================================================================
-- PU Padosi - Accountability Layer Phase 4: Disputes, Evidence, Appeals & Retention
-- Features:
--   1. loan_disputes table + dispute-evidence private bucket + item freeze flag
--   2. open_loan_dispute (inside 48h post-return window or handed_over/overdue)
--   3. respond_to_loan_dispute (48h defense counter-evidence window)
--   4. admin_decide_dispute (fixed outcomes, written reason, SLA, frivolous, lost)
--   5. appeal_dispute_decision + admin_decide_appeal (CHECK + RPC different-admin)
--   6. admin_get_dispute_chat (Rule 6: disputed-only + audit log) & restricted chat RLS
--   7. admin_get_user_dispute_stats & configurable closed_dispute_retention_days purge
--   8. Account deletion anonymizes disputes while retaining resolved outcomes
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend Listings / Loans & Create loan_disputes + Sanctions FK + Indexes
-- ----------------------------------------------------------------------------
alter table public.listings
  add column if not exists is_frozen_dispute boolean not null default false;

create index if not exists idx_listings_frozen_dispute
  on public.listings(id)
  where is_frozen_dispute = true;

alter table public.loans
  add column if not exists is_item_permanently_lost boolean not null default false;

create table if not exists public.loan_disputes (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete cascade,
  opened_by uuid not null references public.profiles(id) on delete cascade,
  against_user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (
    category in (
      'damage',
      'loss',
      'missing_accessory',
      'not_received',
      'not_as_described',
      'asked_for_money',
      'other'
    )
  ),
  description text not null check (char_length(btrim(description)) between 5 and 2000),
  opener_photo_paths text[] not null default '{}' check (cardinality(opener_photo_paths) <= 4),
  response_deadline timestamptz not null,
  responded_by uuid references public.profiles(id) on delete set null,
  response_text text check (response_text is null or char_length(btrim(response_text)) between 1 and 2000),
  respondent_photo_paths text[] not null default '{}' check (cardinality(respondent_photo_paths) <= 4),
  responded_at timestamptz,
  sla_deadline timestamptz not null,
  status text not null default 'open' check (
    status in ('open', 'awaiting_admin', 'decided', 'appealed', 'appeal_decided')
  ),
  outcome text check (
    outcome is null or outcome in ('no_fault', 'warning', 'karma_penalty', 'temp_suspension', 'ban')
  ),
  fault_party text check (
    fault_party is null or fault_party in ('none', 'borrower', 'lender')
  ),
  suspension_days integer check (suspension_days is null or suspension_days between 1 and 365),
  is_frivolous boolean not null default false,
  decision_reason text,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  appeal_count integer not null default 0 check (appeal_count >= 0),
  appealed_by uuid references public.profiles(id) on delete set null,
  appeal_reason text,
  appealed_at timestamptz,
  appeal_outcome text check (
    appeal_outcome is null or appeal_outcome in ('no_fault', 'warning', 'karma_penalty', 'temp_suspension', 'ban')
  ),
  appeal_fault_party text check (
    appeal_fault_party is null or appeal_fault_party in ('none', 'borrower', 'lender')
  ),
  appeal_suspension_days integer check (appeal_suspension_days is null or appeal_suspension_days between 1 and 365),
  appeal_is_frivolous boolean not null default false,
  appeal_decision_reason text,
  appeal_decided_by uuid references public.profiles(id) on delete set null,
  appeal_decided_at timestamptz,
  evidence_purge_after timestamptz,
  evidence_purged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loan_disputes_parties_diff check (opened_by <> against_user_id),
  constraint loan_disputes_appeal_different_admin check (
    appeal_decided_by is null or decided_by is null or appeal_decided_by <> decided_by
  ),
  constraint loan_disputes_decision_reason_req check (
    outcome is null or char_length(btrim(coalesce(decision_reason, ''))) >= 5
  ),
  constraint loan_disputes_appeal_reason_req check (
    appeal_outcome is null or char_length(btrim(coalesce(appeal_decision_reason, ''))) >= 5
  )
);

create unique index if not exists uq_active_dispute_per_loan
  on public.loan_disputes(loan_id)
  where status in ('open', 'awaiting_admin', 'appealed');

create index if not exists idx_loan_disputes_loan_created
  on public.loan_disputes(loan_id, created_at desc);

create index if not exists idx_loan_disputes_status_sla
  on public.loan_disputes(status, sla_deadline asc);

create index if not exists idx_loan_disputes_opened_by
  on public.loan_disputes(opened_by);

create index if not exists idx_loan_disputes_against_user
  on public.loan_disputes(against_user_id);

create index if not exists idx_loan_disputes_decided_by
  on public.loan_disputes(decided_by)
  where decided_by is not null;

create index if not exists idx_loan_disputes_purge
  on public.loan_disputes(evidence_purge_after)
  where evidence_purged_at is null and evidence_purge_after is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'sanctions_dispute_id_fkey'
  ) then
    alter table public.sanctions
      add constraint sanctions_dispute_id_fkey
      foreign key (dispute_id) references public.loan_disputes(id) on delete set null;
  end if;
end $$;

create index if not exists idx_sanctions_dispute
  on public.sanctions(dispute_id)
  where dispute_id is not null;

alter table public.loan_disputes enable row level security;

drop policy if exists "Dispute participants or admins read disputes" on public.loan_disputes;
create policy "Dispute participants or admins read disputes"
  on public.loan_disputes for select
  to authenticated
  using (
    (select public.is_verified_campus_user())
    and (
      (select public.is_admin())
      or (select auth.uid()) in (opened_by, against_user_id)
    )
  );

-- Backfill existing disputed loans so every legacy disputed loan has a tracked row
insert into public.loan_disputes (
  loan_id,
  opened_by,
  against_user_id,
  category,
  description,
  response_deadline,
  sla_deadline,
  status
)
select
  l.id,
  l.lender_id,
  l.borrower_id,
  'other',
  coalesce(nullif(btrim(l.dispute_reason), ''), 'Legacy loan dispute imported into accountability queue.'),
  l.updated_at + make_interval(hours => public.get_policy_int('dispute_response_window_hours', 48)),
  l.updated_at + make_interval(hours => public.get_policy_int('dispute_admin_sla_hours', 48)),
  'open'
from public.loans l
where l.status = 'disputed'
  and not exists (
    select 1 from public.loan_disputes d
    where d.loan_id = l.id and d.status in ('open', 'awaiting_admin', 'appealed')
  )
on conflict do nothing;

-- ----------------------------------------------------------------------------
-- 2. Private Storage Bucket: dispute-evidence & Strict Path + Purge Policies
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'dispute-evidence',
  'dispute-evidence',
  false,
  524288,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.is_valid_dispute_photo_path(
  p_loan_id uuid,
  p_path text
)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_path is not null
    and position('..' in p_path) = 0
    and position('//' in p_path) = 0
    and p_path ~ ('^' || p_loan_id::text || '/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$');
$$;

drop policy if exists "Dispute participants or admins read evidence photos" on storage.objects;
create policy "Dispute participants or admins read evidence photos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'dispute-evidence'
    and (select public.is_verified_campus_user())
    and exists (
      select 1
      from public.loans l
      where l.id::text = (storage.foldername(name))[1]
        and (
          (select public.is_admin())
          or l.lender_id = (select auth.uid())
          or l.borrower_id = (select auth.uid())
        )
        and not exists (
          select 1
          from public.loan_disputes d
          where d.loan_id = l.id
            and d.evidence_purged_at is not null
            and not exists (
              select 1
              from public.loan_disputes d2
              where d2.loan_id = l.id
                and d2.evidence_purged_at is null
            )
        )
    )
  );

drop policy if exists "Loan participants upload dispute evidence photos" on storage.objects;
create policy "Loan participants upload dispute evidence photos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'dispute-evidence'
    and (select public.is_verified_campus_user())
    and exists (
      select 1
      from public.loans l
      where l.id::text = (storage.foldername(name))[1]
        and l.status in ('handed_over', 'overdue', 'returned', 'disputed')
        and (l.lender_id = (select auth.uid()) or l.borrower_id = (select auth.uid()))
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Restrict Admin Chat Access to Disputed Loans + Audited RPC (Rule 6 / C4)
-- ----------------------------------------------------------------------------
drop policy if exists "Loan participants or admins read chat" on public.loan_messages;
create policy "Loan participants or admins read chat"
  on public.loan_messages for select
  to authenticated
  using (
    (select public.is_verified_campus_user())
    and exists (
      select 1
      from public.loans l
      where l.id = loan_id
        and l.status in ('accepted', 'handed_over', 'overdue', 'disputed', 'returned')
        and (
          l.lender_id = (select auth.uid())
          or l.borrower_id = (select auth.uid())
        )
    )
  );

create or replace function public.admin_get_dispute_chat(
  p_loan_id uuid
)
returns setof public.loan_messages
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.loans;
begin
  if not public.is_admin() then
    raise exception 'Only admins can inspect disputed loan chat logs.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.status <> 'disputed' and not exists (
    select 1
    from public.loan_disputes d
    where d.loan_id = p_loan_id
      and d.evidence_purged_at is null
  ) then
    raise exception 'Admin chat inspection is only allowed for loans with an active or unpurged dispute.'
      using errcode = 'insufficient_privilege';
  end if;

  insert into public.admin_audit_logs (admin_id, action, target_type, target_id, details)
  values (
    auth.uid(),
    'view_dispute_chat',
    'loan',
    p_loan_id,
    jsonb_build_object('loan_status', v_loan.status)
  );

  return query
  select m.*
  from public.loan_messages m
  where m.loan_id = p_loan_id
  order by m.created_at asc;
end;
$$;

grant execute on function public.admin_get_dispute_chat(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Guard Disputed/Frozen Listings Across Request, Offer Accept & Pickup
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
  where id = p_listing_id and deleted_at is null and is_hidden = false
  for update;

  if not found then
    raise exception 'Listing not found.' using errcode = 'no_data_found';
  end if;

  if public.is_blocked_between(v_listing.owner_id, v_uid) then
    raise exception 'You cannot borrow from a blocked user.' using errcode = 'insufficient_privilege';
  end if;

  if v_listing.is_frozen_dispute then
    raise exception 'This item is temporarily frozen while an active dispute is being resolved.'
      using errcode = 'check_violation';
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

  perform public.assert_borrow_eligible(v_uid, v_listing.estimated_value_inr);

  insert into public.loans (
    listing_id,
    lender_id,
    borrower_id,
    item_title,
    estimated_value_inr,
    accessories_snapshot,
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
    coalesce(v_listing.accessories, '[]'::jsonb),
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
  v_listing public.listings;
  v_loan public.loans;
  v_est_value integer;
  v_accessories jsonb := '[]'::jsonb;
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

  if v_offer.listing_id is not null then
    select * into v_listing from public.listings where id = v_offer.listing_id for update;
    if found and v_listing.is_frozen_dispute then
      raise exception 'This linked item is frozen while a dispute is under review.'
        using errcode = 'check_violation';
    end if;
    if exists (
      select 1 from public.loans
      where listing_id = v_offer.listing_id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'The linked item is already in an active loan.' using errcode = 'check_violation';
    end if;

    v_est_value := v_listing.estimated_value_inr;
    v_accessories := coalesce(v_listing.accessories, '[]'::jsonb);
  end if;

  perform public.assert_borrow_eligible(v_request.borrower_id, v_est_value);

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
    accessories_snapshot,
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
    coalesce(v_accessories, '[]'::jsonb),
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
  v_listing public.listings;
  v_notify_user uuid;
  v_notify_title text;
  v_notify_body text;
  v_other_user uuid;
  v_peer_checked_in boolean := false;
  v_notice_hours integer := public.get_policy_int('cancellation_notice_hours', 2);
  v_no_show_penalty integer := public.get_policy_int('karma_no_show', -5);
  v_is_late_cancel boolean := false;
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

  if v_loan.status = 'requested' and p_next_status = 'accepted' then
    if v_uid <> v_loan.lender_id and not v_is_admin then
      raise exception 'Only the lender can accept a borrow request.' using errcode = 'insufficient_privilege';
    end if;
    if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
      raise exception 'Cannot accept loan because one participant blocked the other.' using errcode = 'insufficient_privilege';
    end if;
    if v_loan.listing_id is not null then
      select * into v_listing from public.listings where id = v_loan.listing_id for update;
      if found and v_listing.is_frozen_dispute then
        raise exception 'Cannot accept request: item is frozen pending dispute resolution.'
          using errcode = 'check_violation';
      end if;
      if exists (
        select 1 from public.loans
        where listing_id = v_loan.listing_id
          and id <> v_loan.id
          and status in ('accepted', 'handed_over', 'overdue', 'disputed')
      ) then
        raise exception 'This item already has another active loan.' using errcode = 'check_violation';
      end if;
    end if;

    perform public.assert_borrow_eligible(v_loan.borrower_id, v_loan.estimated_value_inr);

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

    if v_loan.status = 'accepted' and not v_is_admin then
      v_other_user := case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end;
      select exists (
        select 1
        from public.loan_checkins
        where loan_id = p_loan_id
          and phase = 'pickup'
          and user_id = v_other_user
      ) into v_peer_checked_in;

      v_is_late_cancel := v_peer_checked_in or (
        v_notice_hours > 0
        and now() - coalesce(v_loan.accepted_at, v_loan.created_at) > interval '15 minutes'
        and (v_loan.due_at - now()) < make_interval(hours => v_notice_hours)
      );
    end if;

    update public.loans
    set status = 'cancelled',
        cancelled_by = v_uid,
        cancelled_at = now(),
        cancellation_reason = nullif(btrim(coalesce(p_reason, '')), ''),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null and not exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      update public.listings
      set is_available = (not is_frozen_dispute), updated_at = now()
      where id = v_loan.listing_id;
    end if;

    if v_is_late_cancel and v_no_show_penalty < 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_uid,
        v_no_show_penalty,
        'no_show',
        'Last-minute cancellation without ' || v_notice_hours::text || 'h notice / after peer arrived on "' || v_loan.item_title || '".',
        'loan',
        v_loan.id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;

      if found then
        insert into public.sanctions (user_id, sanction_type, reason, source_type, loan_id, is_appealable)
        values (
          v_uid,
          'karma_penalty',
          'Late cancellation without notice / after peer checked in on "' || v_loan.item_title || '".',
          'system',
          v_loan.id,
          true
        );
      end if;

      perform public.log_event(
        v_loan.id,
        'late_cancellation_penalty',
        'accepted',
        'cancelled',
        v_uid,
        case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end,
        jsonb_build_object(
          'peer_checked_in', v_peer_checked_in,
          'notice_hours', v_notice_hours,
          'karma_penalty', v_no_show_penalty
        )
      );
    end if;

    v_notify_user := case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end;
    v_notify_title := 'Loan cancelled';
    v_notify_body := 'The loan for "' || v_loan.item_title || '" was cancelled before pickup.';

  elsif v_loan.status in ('handed_over', 'overdue') and p_next_status = 'disputed' then
    raise exception 'Use the structured dispute form (open_loan_dispute) with a category and details.'
      using errcode = 'check_violation';

  elsif v_loan.status = 'disputed' and p_next_status = 'returned' and v_is_admin then
    raise exception 'Use the Admin Dispute Queue decision controls to close disputed loans with a recorded outcome.'
      using errcode = 'check_violation';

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
  v_listing public.listings;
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

  select * into v_loan from public.loans where id = p_loan_id for update;
  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.lender_id <> v_uid then
    raise exception 'Only the lender can display the handover QR code.' using errcode = 'insufficient_privilege';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Handover blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if p_phase = 'pickup' then
    if v_loan.status <> 'accepted' then
      raise exception 'Pickup QR requires loan status to be accepted.' using errcode = 'check_violation';
    end if;
    if v_loan.listing_id is not null then
      select * into v_listing from public.listings where id = v_loan.listing_id for update;
      if found and v_listing.is_frozen_dispute then
        raise exception 'Pickup blocked: item is frozen due to an active dispute.' using errcode = 'check_violation';
      end if;
      if exists (
        select 1 from public.loans
        where listing_id = v_loan.listing_id
          and id <> v_loan.id
          and status in ('accepted', 'handed_over', 'overdue', 'disputed')
      ) then
        raise exception 'Pickup blocked: item is already in another active loan.' using errcode = 'check_violation';
      end if;
    end if;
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

create or replace function public.lender_attest_pickup(
  p_loan_id uuid,
  p_photo_path text,
  p_checklist jsonb default '[]'::jsonb,
  p_photo_angles text[] default array['overview', 'detail']::text[]
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_listing public.listings;
  v_confirm_hours integer := public.get_policy_int('handover_confirm_window_hours', 24);
  v_deadline timestamptz := now() + make_interval(hours => v_confirm_hours);
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if not public.is_valid_handover_photo_path(p_loan_id, 'pickup', p_photo_path) then
    raise exception 'Invalid lender condition photo path.' using errcode = 'check_violation';
  end if;

  if coalesce(array_length(p_photo_angles, 1), 0) < 1 then
    raise exception 'Confirm required photo angles before attesting handover.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.lender_id <> v_uid then
    raise exception 'Only the lender can confirm handed over without QR scan.' using errcode = 'insufficient_privilege';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Handover blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status <> 'accepted' then
    raise exception 'Attested pickup requires an accepted loan (current: %).', v_loan.status
      using errcode = 'check_violation';
  end if;

  if v_loan.listing_id is not null then
    select * into v_listing from public.listings where id = v_loan.listing_id for update;
    if found and v_listing.is_frozen_dispute then
      raise exception 'Pickup blocked: item is frozen due to an active dispute.' using errcode = 'check_violation';
    end if;
    if exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'Pickup blocked: item is already in another active loan.' using errcode = 'check_violation';
    end if;
  end if;

  if not public.checklist_covers_snapshot(v_loan.accessories_snapshot, p_checklist) then
    raise exception 'Confirm all included accessories before marking handed over.' using errcode = 'check_violation';
  end if;

  insert into public.handovers (
    loan_id,
    phase,
    method,
    lender_photo_path,
    lender_photo_at,
    attested_at,
    confirm_deadline,
    confirmed_at,
    confirmed_by,
    lender_checklist,
    lender_photo_angles
  )
  values (
    p_loan_id,
    'pickup',
    'lender_attested',
    p_photo_path,
    now(),
    now(),
    v_deadline,
    null,
    null,
    coalesce(p_checklist, '[]'::jsonb),
    p_photo_angles
  )
  on conflict (loan_id, phase) do update
  set method = 'lender_attested',
      lender_photo_path = excluded.lender_photo_path,
      lender_photo_at = excluded.lender_photo_at,
      attested_at = excluded.attested_at,
      confirm_deadline = excluded.confirm_deadline,
      confirmed_at = null,
      confirmed_by = null,
      lender_checklist = excluded.lender_checklist,
      lender_photo_angles = excluded.lender_photo_angles
  where public.handovers.confirmed_at is null;

  if not found then
    raise exception 'Pickup handover is already confirmed.' using errcode = 'check_violation';
  end if;

  update public.loans
  set status = 'handed_over',
      handed_over_at = now(),
      updated_at = now()
  where id = p_loan_id
  returning * into v_loan;

  perform public.log_event(
    v_loan.id,
    'pickup_lender_attested',
    'accepted',
    'handed_over',
    v_uid,
    'lender',
    jsonb_build_object(
      'method', 'lender_attested',
      'confirm_deadline', v_deadline,
      'accessories', p_checklist,
      'photo_angles', p_photo_angles
    )
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_loan.borrower_id,
    'lender_attested_pending',
    'Confirm item pickup within ' || v_confirm_hours::text || 'h',
    'Lender marked "' || v_loan.item_title || '" as handed over without QR. Confirm receipt or dispute within ' || v_confirm_hours::text || ' hours.',
    'loan',
    v_loan.id
  );

  return v_loan;
end;
$$;

-- Sync Phase 2 lender_attested dispute path directly into loan_disputes
create or replace function public.respond_attested_pickup(
  p_loan_id uuid,
  p_decision text,
  p_dispute_category text default null,
  p_reason text default null,
  p_photo_path text default null,
  p_checklist jsonb default '[]'::jsonb
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_handover public.handovers;
  v_clean_reason text := btrim(coalesce(p_reason, ''));
  v_cat text := btrim(coalesce(p_dispute_category, ''));
  v_resp_hours integer := public.get_policy_int('dispute_response_window_hours', 48);
  v_sla_hours integer := public.get_policy_int('dispute_admin_sla_hours', 48);
  v_admin record;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_decision not in ('confirm', 'dispute') then
    raise exception 'Decision must be confirm or dispute.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.borrower_id <> v_uid then
    raise exception 'Only the borrower can confirm or dispute an attested pickup.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Loan is no longer awaiting pickup confirmation.' using errcode = 'check_violation';
  end if;

  select * into v_handover
  from public.handovers
  where loan_id = p_loan_id and phase = 'pickup'
  for update;

  if not found or v_handover.method <> 'lender_attested' then
    raise exception 'This loan was not handed over via lender attestation.' using errcode = 'check_violation';
  end if;

  if v_handover.confirmed_at is not null and p_decision = 'confirm' then
    return v_loan;
  end if;

  if p_photo_path is not null and not public.is_valid_handover_photo_path(p_loan_id, 'pickup', p_photo_path) then
    raise exception 'Invalid borrower condition photo path.' using errcode = 'check_violation';
  end if;

  if p_decision = 'confirm' then
    if not public.checklist_covers_snapshot(v_loan.accessories_snapshot, p_checklist) then
      raise exception 'Confirm every listed accessory before confirming pickup.' using errcode = 'check_violation';
    end if;

    update public.handovers
    set confirmed_at = now(),
        confirmed_by = 'borrower_tap',
        borrower_checklist = coalesce(p_checklist, '[]'::jsonb),
        borrower_photo_path = coalesce(p_photo_path, borrower_photo_path),
        borrower_photo_at = case when p_photo_path is not null then now() else borrower_photo_at end
    where id = v_handover.id;

    perform public.log_event(
      v_loan.id,
      'handover_borrower_confirmed',
      v_loan.status,
      v_loan.status,
      v_uid,
      'borrower',
      jsonb_build_object('method', 'lender_attested', 'accessories', p_checklist)
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.lender_id,
      'pickup_confirmed',
      'Borrower confirmed pickup',
      'Borrower confirmed receipt of "' || v_loan.item_title || '".',
      'loan',
      v_loan.id
    );
  else
    if v_handover.confirmed_at is not null then
      raise exception 'Attested pickup confirmation window already closed; open a regular loan dispute instead.'
        using errcode = 'check_violation';
    end if;

    if v_cat not in ('not_received', 'not_as_described', 'missing_accessory', 'damage') then
      v_cat := 'not_received';
    end if;
    if char_length(v_clean_reason) < 5 then
      raise exception 'Provide at least 5 characters explaining the issue.' using errcode = 'check_violation';
    end if;

    if p_photo_path is not null then
      update public.handovers
      set borrower_photo_path = p_photo_path,
          borrower_photo_at = now()
      where id = v_handover.id;
    end if;

    update public.loans
    set status = 'disputed',
        dispute_reason = '[' || v_cat || '] ' || v_clean_reason,
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null then
      update public.listings
      set is_available = false,
          is_frozen_dispute = true,
          updated_at = now()
      where id = v_loan.listing_id;
    end if;

    insert into public.loan_disputes (
      loan_id,
      opened_by,
      against_user_id,
      category,
      description,
      response_deadline,
      sla_deadline
    )
    values (
      v_loan.id,
      v_uid,
      v_loan.lender_id,
      v_cat,
      v_clean_reason,
      now() + make_interval(hours => v_resp_hours),
      now() + make_interval(hours => v_sla_hours)
    )
    on conflict do nothing;

    perform public.log_event(
      v_loan.id,
      'attested_pickup_disputed',
      'handed_over',
      'disputed',
      v_uid,
      'borrower',
      jsonb_build_object('category', v_cat, 'reason', v_clean_reason)
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.lender_id,
      'loan_disputed',
      'Pickup disputed by borrower',
      'Borrower disputed attested pickup of "' || v_loan.item_title || '" (' || v_cat || '). Submit your response within ' || v_resp_hours::text || 'h.',
      'loan',
      v_loan.id
    );

    for v_admin in
      select id from public.profiles
      where role = 'admin' and deleted_at is null and is_suspended = false
        and id not in (v_loan.lender_id, v_loan.borrower_id)
    loop
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values (
        v_admin.id,
        'admin_dispute_opened',
        'New attested pickup dispute',
        'Dispute (' || v_cat || ') opened on "' || v_loan.item_title || '". SLA ' || v_sla_hours::text || 'h.',
        'loan',
        v_loan.id
      );
    end loop;
  end if;

  return v_loan;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Structured Dispute Lifecycle RPCs (Open, Respond, Decide, Appeal)
-- ----------------------------------------------------------------------------
create or replace function public.open_loan_dispute(
  p_loan_id uuid,
  p_category text,
  p_description text,
  p_photo_paths text[] default '{}'
)
returns public.loan_disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_prev_status text;
  v_against_user uuid;
  v_clean_desc text := btrim(coalesce(p_description, ''));
  v_paths text[] := coalesce(p_photo_paths, '{}'::text[]);
  v_path text;
  v_window_hours integer := public.get_policy_int('dispute_window_after_return_hours', 48);
  v_resp_hours integer := public.get_policy_int('dispute_response_window_hours', 48);
  v_sla_hours integer := public.get_policy_int('dispute_admin_sla_hours', 48);
  v_dispute public.loan_disputes;
  v_admin record;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if p_category not in (
    'damage', 'loss', 'missing_accessory', 'not_received', 'not_as_described', 'asked_for_money', 'other'
  ) then
    raise exception 'Invalid dispute category.' using errcode = 'check_violation';
  end if;

  if char_length(v_clean_desc) < 5 or char_length(v_clean_desc) > 2000 then
    raise exception 'Dispute description must be between 5 and 2000 characters.' using errcode = 'check_violation';
  end if;

  if cardinality(v_paths) > 4 then
    raise exception 'Upload up to 4 dispute evidence photos.' using errcode = 'check_violation';
  end if;

  foreach v_path in array v_paths loop
    if not public.is_valid_dispute_photo_path(p_loan_id, v_path) then
      raise exception 'Invalid dispute evidence photo path.' using errcode = 'check_violation';
    end if;
  end loop;

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid <> v_loan.lender_id and v_uid <> v_loan.borrower_id then
    raise exception 'Only loan participants can open a dispute.' using errcode = 'insufficient_privilege';
  end if;

  v_against_user := case when v_uid = v_loan.lender_id then v_loan.borrower_id else v_loan.lender_id end;
  v_prev_status := v_loan.status;

  if v_loan.status in ('handed_over', 'overdue') then
    null;
  elsif v_loan.status = 'returned' then
    if v_loan.returned_at is null or now() > v_loan.returned_at + make_interval(hours => v_window_hours) then
      raise exception 'Post-return dispute window (% hours) has closed.', v_window_hours
        using errcode = 'check_violation';
    end if;
    if v_loan.listing_id is not null and exists (
      select 1 from public.loans
      where listing_id = v_loan.listing_id
        and id <> v_loan.id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'Cannot open a dispute on this item because it is currently in another active loan.'
        using errcode = 'check_violation';
    end if;
  else
    raise exception 'Disputes can only be opened on handed_over, overdue, or recently returned loans.'
      using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.loan_disputes
    where loan_id = p_loan_id and status in ('open', 'awaiting_admin', 'appealed')
  ) then
    raise exception 'An active dispute already exists for this loan.' using errcode = 'check_violation';
  end if;

  if v_loan.listing_id is not null then
    perform 1 from public.listings where id = v_loan.listing_id for update;
    update public.listings
    set is_available = false,
        is_frozen_dispute = true,
        updated_at = now()
    where id = v_loan.listing_id;
  end if;

  update public.loans
  set status = 'disputed',
      dispute_reason = '[' || p_category || '] ' || v_clean_desc,
      updated_at = now()
  where id = p_loan_id;

  insert into public.loan_disputes (
    loan_id,
    opened_by,
    against_user_id,
    category,
    description,
    opener_photo_paths,
    response_deadline,
    sla_deadline,
    status
  )
  values (
    p_loan_id,
    v_uid,
    v_against_user,
    p_category,
    v_clean_desc,
    v_paths,
    now() + make_interval(hours => v_resp_hours),
    now() + make_interval(hours => v_sla_hours),
    'open'
  )
  returning * into v_dispute;

  perform public.log_event(
    p_loan_id,
    'dispute_opened',
    v_prev_status,
    'disputed',
    v_uid,
    case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end,
    jsonb_build_object(
      'dispute_id', v_dispute.id,
      'category', p_category,
      'photo_count', cardinality(v_paths),
      'response_deadline', v_dispute.response_deadline
    )
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_against_user,
    'loan_disputed',
    'Dispute opened — Response requested (' || v_resp_hours::text || 'h)',
    'A dispute (' || p_category || ') was opened on "' || v_loan.item_title || '". Submit your evidence within ' || v_resp_hours::text || ' hours.',
    'loan',
    v_loan.id
  );

  for v_admin in
    select id from public.profiles
    where role = 'admin' and deleted_at is null and is_suspended = false
      and id not in (v_loan.lender_id, v_loan.borrower_id)
  loop
    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_admin.id,
      'admin_dispute_opened',
      'New dispute in queue (' || p_category || ')',
      'Dispute opened on "' || v_loan.item_title || '". Target admin SLA: ' || v_sla_hours::text || 'h.',
      'loan',
      v_loan.id
    );
  end loop;

  return v_dispute;
end;
$$;

grant execute on function public.open_loan_dispute(uuid, text, text, text[]) to authenticated;

create or replace function public.respond_to_loan_dispute(
  p_dispute_id uuid,
  p_response_text text,
  p_photo_paths text[] default '{}'
)
returns public.loan_disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_dispute public.loan_disputes;
  v_loan public.loans;
  v_clean_resp text := btrim(coalesce(p_response_text, ''));
  v_paths text[] := coalesce(p_photo_paths, '{}'::text[]);
  v_path text;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if char_length(v_clean_resp) < 5 or char_length(v_clean_resp) > 2000 then
    raise exception 'Response explanation must be between 5 and 2000 characters.' using errcode = 'check_violation';
  end if;

  if cardinality(v_paths) > 4 then
    raise exception 'Upload up to 4 counter-evidence photos.' using errcode = 'check_violation';
  end if;

  select * into v_dispute
  from public.loan_disputes
  where id = p_dispute_id
  for update;

  if not found then
    raise exception 'Dispute not found.' using errcode = 'no_data_found';
  end if;

  if v_dispute.against_user_id <> v_uid then
    raise exception 'Only the other party can submit a dispute response.' using errcode = 'insufficient_privilege';
  end if;

  if v_dispute.status <> 'open' or v_dispute.responded_at is not null then
    raise exception 'This dispute response has already been submitted or closed.' using errcode = 'check_violation';
  end if;

  if now() > v_dispute.response_deadline then
    raise exception 'The response window for this dispute has elapsed.' using errcode = 'check_violation';
  end if;

  foreach v_path in array v_paths loop
    if not public.is_valid_dispute_photo_path(v_dispute.loan_id, v_path) then
      raise exception 'Invalid counter-evidence photo path.' using errcode = 'check_violation';
    end if;
  end loop;

  select * into v_loan from public.loans where id = v_dispute.loan_id;

  update public.loan_disputes
  set responded_by = v_uid,
      response_text = v_clean_resp,
      respondent_photo_paths = v_paths,
      responded_at = now(),
      status = 'awaiting_admin',
      updated_at = now()
  where id = p_dispute_id
  returning * into v_dispute;

  perform public.log_event(
    v_dispute.loan_id,
    'dispute_responded',
    'disputed',
    'disputed',
    v_uid,
    case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end,
    jsonb_build_object('dispute_id', v_dispute.id, 'photo_count', cardinality(v_paths))
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_dispute.opened_by,
    'dispute_responded',
    'Dispute response submitted',
    'Counter-evidence was added for "' || coalesce(v_loan.item_title, 'item') || '". An admin will review.',
    'loan',
    v_dispute.loan_id
  );

  return v_dispute;
end;
$$;

grant execute on function public.respond_to_loan_dispute(uuid, text, text[]) to authenticated;

-- Internal helper to apply sanction/Karma effects for a dispute or appeal decision
create or replace function public.apply_dispute_decision_effects(
  p_dispute public.loan_disputes,
  p_loan public.loans,
  p_admin_id uuid,
  p_outcome text,
  p_fault_party text,
  p_suspension_days integer,
  p_reason text,
  p_is_frivolous boolean,
  p_mark_item_lost boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fault_user uuid := null;
  v_lost_penalty integer := public.get_policy_int('karma_dispute_lost', -15);
  v_friv_penalty integer := public.get_policy_int('karma_frivolous_dispute', -10);
  v_lost boolean := coalesce(p_mark_item_lost, false) and p_outcome <> 'no_fault';
  v_ends_at timestamptz := null;
begin
  if p_fault_party = 'borrower' then
    v_fault_user := p_loan.borrower_id;
  elsif p_fault_party = 'lender' then
    v_fault_user := p_loan.lender_id;
  end if;

  if p_outcome in ('karma_penalty', 'temp_suspension', 'ban') and v_fault_user is not null then
    if v_lost_penalty < 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_fault_user,
        v_lost_penalty,
        'dispute_penalty',
        'Dispute ruled against user (' || p_outcome || ') on "' || p_loan.item_title || '": ' || p_reason,
        'dispute',
        p_dispute.id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;

    delete from public.user_badges
    where user_id = v_fault_user and badge_code = 'trusted_lender';
  end if;

  if p_outcome in ('warning', 'karma_penalty', 'temp_suspension', 'ban') and v_fault_user is not null then
    if p_outcome = 'temp_suspension' then
      v_ends_at := now() + make_interval(days => p_suspension_days);
    end if;

    insert into public.sanctions (
      user_id,
      sanction_type,
      reason,
      source_type,
      issued_by,
      loan_id,
      dispute_id,
      ends_at,
      is_appealable
    )
    values (
      v_fault_user,
      p_outcome,
      left('Dispute outcome (' || p_outcome || '): ' || p_reason, 500),
      'admin',
      p_admin_id,
      p_loan.id,
      p_dispute.id,
      v_ends_at,
      true
    );

    if p_outcome in ('temp_suspension', 'ban') then
      update public.profiles
      set is_suspended = true, updated_at = now()
      where id = v_fault_user;
    end if;
  end if;

  if p_is_frivolous and v_friv_penalty < 0 then
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      p_dispute.opened_by,
      v_friv_penalty,
      'frivolous_dispute',
      'Dispute marked frivolous or false on "' || p_loan.item_title || '".',
      'dispute',
      p_dispute.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;

    insert into public.sanctions (
      user_id,
      sanction_type,
      reason,
      source_type,
      issued_by,
      loan_id,
      dispute_id,
      is_appealable
    )
    values (
      p_dispute.opened_by,
      'karma_penalty',
      left('Frivolous/false dispute penalty on "' || p_loan.item_title || '".', 500),
      'admin',
      p_admin_id,
      p_loan.id,
      p_dispute.id,
      true
    );
  end if;

  update public.loans
  set status = 'returned',
      returned_at = coalesce(returned_at, now()),
      dispute_fault_user_id = case
        when p_outcome in ('karma_penalty', 'temp_suspension', 'ban') then v_fault_user
        else null
      end,
      dispute_reason = left(p_reason, 500),
      is_item_permanently_lost = v_lost,
      updated_at = now()
  where id = p_loan.id;

  -- Unfreeze listing on closure (keep unavailable if marked permanently lost)
  if p_loan.listing_id is not null then
    update public.listings
    set is_frozen_dispute = false,
        is_available = case
          when v_lost then false
          when exists (
            select 1 from public.loans l2
            where l2.listing_id = p_loan.listing_id
              and l2.id <> p_loan.id
              and l2.status in ('accepted', 'handed_over', 'overdue', 'disputed')
          ) then false
          else true
        end,
        updated_at = now()
    where id = p_loan.listing_id;
  end if;

  -- Lift system overdue borrow_lock when no overdue loans remain for borrower
  if not exists (
    select 1 from public.loans
    where borrower_id = p_loan.borrower_id
      and id <> p_loan.id
      and status = 'overdue'
  ) then
    update public.sanctions
    set lifted_at = now(),
        lift_reason = 'Dispute resolved and loan closed.'
    where user_id = p_loan.borrower_id
      and source_type = 'system'
      and sanction_type = 'borrow_lock'
      and lifted_at is null;
  end if;
end;
$$;

revoke all on function public.apply_dispute_decision_effects(
  public.loan_disputes, public.loans, uuid, text, text, integer, text, boolean, boolean
) from public, anon, authenticated;

create or replace function public.admin_decide_dispute(
  p_dispute_id uuid,
  p_outcome text,
  p_fault_party text default 'none',
  p_suspension_days integer default null,
  p_decision_reason text default '',
  p_is_frivolous boolean default false,
  p_mark_item_lost boolean default false
)
returns public.loan_disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_dispute public.loan_disputes;
  v_loan public.loans;
  v_clean_reason text := btrim(coalesce(p_decision_reason, ''));
  v_retention_days integer := public.get_policy_int('closed_dispute_retention_days', 30);
begin
  if not public.is_admin() then
    raise exception 'Only admins can decide disputes.' using errcode = 'insufficient_privilege';
  end if;

  if p_outcome not in ('no_fault', 'warning', 'karma_penalty', 'temp_suspension', 'ban') then
    raise exception 'Invalid fixed dispute outcome.' using errcode = 'check_violation';
  end if;

  if p_outcome = 'no_fault' and p_fault_party <> 'none' then
    raise exception 'Fault party must be none for a no_fault outcome.' using errcode = 'check_violation';
  end if;

  if p_outcome <> 'no_fault' and p_fault_party not in ('borrower', 'lender') then
    raise exception 'Select borrower or lender as fault party for sanction outcomes.' using errcode = 'check_violation';
  end if;

  if p_outcome = 'temp_suspension' and (p_suspension_days is null or p_suspension_days < 1 or p_suspension_days > 365) then
    raise exception 'Temporary suspension requires 1 to 365 days.' using errcode = 'check_violation';
  end if;

  if char_length(v_clean_reason) < 5 then
    raise exception 'Written reason (at least 5 characters) is required for every dispute decision.'
      using errcode = 'check_violation';
  end if;

  select * into v_dispute
  from public.loan_disputes
  where id = p_dispute_id
  for update;

  if not found then
    raise exception 'Dispute not found.' using errcode = 'no_data_found';
  end if;

  if v_dispute.status not in ('open', 'awaiting_admin') then
    raise exception 'This dispute has already been decided.' using errcode = 'check_violation';
  end if;

  select * into v_loan
  from public.loans
  where id = v_dispute.loan_id
  for update;

  if not found then
    raise exception 'Linked loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid in (v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Admins cannot adjudicate a dispute on their own loan.' using errcode = 'insufficient_privilege';
  end if;

  update public.loan_disputes
  set outcome = p_outcome,
      fault_party = p_fault_party,
      suspension_days = case when p_outcome = 'temp_suspension' then p_suspension_days else null end,
      is_frivolous = coalesce(p_is_frivolous, false),
      decision_reason = v_clean_reason,
      decided_by = v_uid,
      decided_at = now(),
      status = 'decided',
      evidence_purge_after = now() + make_interval(days => v_retention_days),
      updated_at = now()
  where id = p_dispute_id
  returning * into v_dispute;

  perform public.apply_dispute_decision_effects(
    v_dispute,
    v_loan,
    v_uid,
    p_outcome,
    p_fault_party,
    p_suspension_days,
    v_clean_reason,
    coalesce(p_is_frivolous, false),
    coalesce(p_mark_item_lost, false)
  );

  insert into public.admin_audit_logs (admin_id, action, target_type, target_id, details)
  values (
    v_uid,
    'admin_decide_dispute',
    'dispute',
    v_dispute.id,
    jsonb_build_object(
      'loan_id', v_loan.id,
      'outcome', p_outcome,
      'fault_party', p_fault_party,
      'suspension_days', p_suspension_days,
      'is_frivolous', coalesce(p_is_frivolous, false),
      'mark_item_lost', coalesce(p_mark_item_lost, false),
      'reason', v_clean_reason
    )
  );

  perform public.log_event(
    v_loan.id,
    'dispute_decided',
    'disputed',
    'returned',
    v_uid,
    'admin',
    jsonb_build_object(
      'dispute_id', v_dispute.id,
      'outcome', p_outcome,
      'fault_party', p_fault_party,
      'is_frivolous', coalesce(p_is_frivolous, false)
    )
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values
    (
      v_loan.borrower_id,
      'dispute_resolved',
      'Dispute decision: ' || replace(p_outcome, '_', ' '),
      'Outcome for "' || v_loan.item_title || '" (Fault: ' || p_fault_party || '). Reason: ' || v_clean_reason,
      'loan',
      v_loan.id
    ),
    (
      v_loan.lender_id,
      'dispute_resolved',
      'Dispute decision: ' || replace(p_outcome, '_', ' '),
      'Outcome for "' || v_loan.item_title || '" (Fault: ' || p_fault_party || '). Reason: ' || v_clean_reason,
      'loan',
      v_loan.id
    );

  return v_dispute;
end;
$$;

grant execute on function public.admin_decide_dispute(
  uuid, text, text, integer, text, boolean, boolean
) to authenticated;

-- Keep legacy resolve_loan_dispute aligned cleanly so older callers cannot bypass audit logs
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
  v_dispute_id uuid;
  v_outcome text;
  v_note text := coalesce(nullif(btrim(p_resolution_note), ''), 'Resolved via admin queue');
  v_loan public.loans;
begin
  if not public.is_admin() then
    raise exception 'Only admins can resolve disputes.' using errcode = 'insufficient_privilege';
  end if;

  if p_fault_party not in ('borrower', 'lender', 'none') then
    raise exception 'Fault party must be borrower, lender, or none.' using errcode = 'check_violation';
  end if;

  select id into v_dispute_id
  from public.loan_disputes
  where loan_id = p_loan_id and status in ('open', 'awaiting_admin')
  order by created_at desc
  limit 1;

  if v_dispute_id is null then
    select * into v_loan from public.loans where id = p_loan_id;
    if not found or v_loan.status <> 'disputed' then
      raise exception 'Only disputed loans can be resolved.' using errcode = 'check_violation';
    end if;

    insert into public.loan_disputes (
      loan_id, opened_by, against_user_id, category, description, response_deadline, sla_deadline, status
    )
    values (
      v_loan.id, v_loan.lender_id, v_loan.borrower_id, 'other',
      coalesce(nullif(btrim(v_loan.dispute_reason), ''), 'Legacy disputed loan'),
      now(), now(), 'open'
    )
    returning id into v_dispute_id;
  end if;

  v_outcome := case when p_fault_party = 'none' then 'no_fault' else 'karma_penalty' end;

  perform public.admin_decide_dispute(
    v_dispute_id, v_outcome, p_fault_party, null, v_note, false, false
  );

  select * into v_loan from public.loans where id = p_loan_id;
  return v_loan;
end;
$$;

create or replace function public.appeal_dispute_decision(
  p_dispute_id uuid,
  p_appeal_reason text
)
returns public.loan_disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_dispute public.loan_disputes;
  v_loan public.loans;
  v_clean_reason text := btrim(coalesce(p_appeal_reason, ''));
  v_max_appeals integer := public.get_policy_int('max_appeals_per_decision', 1);
  v_sla_hours integer := public.get_policy_int('dispute_admin_sla_hours', 48);
  v_admin record;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  if char_length(v_clean_reason) < 5 or char_length(v_clean_reason) > 2000 then
    raise exception 'Appeal reason must be between 5 and 2000 characters.' using errcode = 'check_violation';
  end if;

  select * into v_dispute
  from public.loan_disputes
  where id = p_dispute_id
  for update;

  if not found then
    raise exception 'Dispute not found.' using errcode = 'no_data_found';
  end if;

  if v_uid not in (v_dispute.opened_by, v_dispute.against_user_id) then
    raise exception 'Only dispute participants can submit an appeal.' using errcode = 'insufficient_privilege';
  end if;

  if v_dispute.status <> 'decided' then
    raise exception 'Appeals can only be filed after an initial decision.' using errcode = 'check_violation';
  end if;

  if v_dispute.appeal_count >= v_max_appeals then
    raise exception 'Maximum appeals (%/% used) reached for this decision.', v_dispute.appeal_count, v_max_appeals
      using errcode = 'check_violation';
  end if;

  select * into v_loan from public.loans where id = v_dispute.loan_id;

  update public.loan_disputes
  set status = 'appealed',
      appeal_count = appeal_count + 1,
      appealed_by = v_uid,
      appeal_reason = v_clean_reason,
      appealed_at = now(),
      sla_deadline = now() + make_interval(hours => v_sla_hours),
      evidence_purge_after = null,
      updated_at = now()
  where id = p_dispute_id
  returning * into v_dispute;

  perform public.log_event(
    v_dispute.loan_id,
    'dispute_appealed',
    'returned',
    'returned',
    v_uid,
    case when v_uid = v_loan.lender_id then 'lender' else 'borrower' end,
    jsonb_build_object('dispute_id', v_dispute.id, 'reason', v_clean_reason)
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end,
    'dispute_appealed',
    'Dispute decision appealed',
    'An appeal was requested for "' || coalesce(v_loan.item_title, 'item') || '". A different admin will review.',
    'loan',
    v_dispute.loan_id
  );

  for v_admin in
    select id from public.profiles
    where role = 'admin'
      and deleted_at is null
      and is_suspended = false
      and id is distinct from v_dispute.decided_by
      and id not in (v_loan.lender_id, v_loan.borrower_id)
  loop
    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_admin.id,
      'admin_dispute_appealed',
      'Appeal awaiting review (different admin)',
      'Appeal submitted on "' || coalesce(v_loan.item_title, 'item') || '". Requires review by an admin other than original decider.',
      'loan',
      v_dispute.loan_id
    );
  end loop;

  return v_dispute;
end;
$$;

grant execute on function public.appeal_dispute_decision(uuid, text) to authenticated;

create or replace function public.admin_decide_appeal(
  p_dispute_id uuid,
  p_outcome text,
  p_fault_party text default 'none',
  p_suspension_days integer default null,
  p_appeal_decision_reason text default '',
  p_is_frivolous boolean default false,
  p_mark_item_lost boolean default false
)
returns public.loan_disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_dispute public.loan_disputes;
  v_loan public.loans;
  v_clean_reason text := btrim(coalesce(p_appeal_decision_reason, ''));
  v_prev_fault_user uuid := null;
  v_prev_lost_pen integer := 0;
  v_prev_friv_pen integer := 0;
  v_retention_days integer := public.get_policy_int('closed_dispute_retention_days', 30);
begin
  if not public.is_admin() then
    raise exception 'Only admins can decide appeals.' using errcode = 'insufficient_privilege';
  end if;

  if p_outcome not in ('no_fault', 'warning', 'karma_penalty', 'temp_suspension', 'ban') then
    raise exception 'Invalid fixed appeal outcome.' using errcode = 'check_violation';
  end if;

  if p_outcome = 'no_fault' and p_fault_party <> 'none' then
    raise exception 'Fault party must be none for a no_fault outcome.' using errcode = 'check_violation';
  end if;

  if p_outcome <> 'no_fault' and p_fault_party not in ('borrower', 'lender') then
    raise exception 'Select borrower or lender as fault party for sanction outcomes.' using errcode = 'check_violation';
  end if;

  if p_outcome = 'temp_suspension' and (p_suspension_days is null or p_suspension_days < 1 or p_suspension_days > 365) then
    raise exception 'Temporary suspension requires 1 to 365 days.' using errcode = 'check_violation';
  end if;

  if char_length(v_clean_reason) < 5 then
    raise exception 'Written appeal decision reason (at least 5 characters) is required.'
      using errcode = 'check_violation';
  end if;

  select * into v_dispute
  from public.loan_disputes
  where id = p_dispute_id
  for update;

  if not found then
    raise exception 'Dispute not found.' using errcode = 'no_data_found';
  end if;

  if v_dispute.status <> 'appealed' then
    raise exception 'Only appealed disputes can receive an appeal ruling.' using errcode = 'check_violation';
  end if;

  if v_dispute.decided_by = v_uid then
    raise exception 'Appeal must be reviewed by a different admin than the original decider.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_loan
  from public.loans
  where id = v_dispute.loan_id
  for update;

  if not found then
    raise exception 'Linked loan not found.' using errcode = 'no_data_found';
  end if;

  if v_uid in (v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Admins cannot adjudicate an appeal on their own loan.' using errcode = 'insufficient_privilege';
  end if;

  -- Lift earlier admin sanctions from initial ruling & reconcile Karma ledger cleanly
  update public.sanctions
  set lifted_at = now(),
      lifted_by = v_uid,
      lift_reason = 'Superseded by appeal decision.'
  where dispute_id = p_dispute_id
    and source_type = 'admin'
    and lifted_at is null;

  if v_dispute.fault_party = 'borrower' then
    v_prev_fault_user := v_loan.borrower_id;
  elsif v_dispute.fault_party = 'lender' then
    v_prev_fault_user := v_loan.lender_id;
  end if;

  if v_prev_fault_user is not null and (
    p_outcome in ('no_fault', 'warning') or p_fault_party is distinct from v_dispute.fault_party
  ) then
    select coalesce(-sum(delta), 0)::integer into v_prev_lost_pen
    from public.karma_ledger
    where user_id = v_prev_fault_user
      and reason_code = 'dispute_penalty'
      and ref_id = p_dispute_id;

    if v_prev_lost_pen > 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_prev_fault_user,
        v_prev_lost_pen,
        'dispute_appeal_reversal',
        'Dispute penalty reversed on different-admin appeal for "' || v_loan.item_title || '".',
        'dispute',
        p_dispute_id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;
  end if;

  if v_dispute.is_frivolous and not coalesce(p_is_frivolous, false) then
    select coalesce(-sum(delta), 0)::integer into v_prev_friv_pen
    from public.karma_ledger
    where user_id = v_dispute.opened_by
      and reason_code = 'frivolous_dispute'
      and ref_id = p_dispute_id;

    if v_prev_friv_pen > 0 then
      insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
      values (
        v_dispute.opened_by,
        v_prev_friv_pen,
        'frivolous_dispute_reversed',
        'Frivolous dispute penalty reversed on appeal for "' || v_loan.item_title || '".',
        'dispute',
        p_dispute_id
      )
      on conflict (user_id, reason_code, ref_id) where ref_id is not null
      do nothing;
    end if;
  end if;

  update public.loan_disputes
  set appeal_outcome = p_outcome,
      appeal_fault_party = p_fault_party,
      appeal_suspension_days = case when p_outcome = 'temp_suspension' then p_suspension_days else null end,
      appeal_is_frivolous = coalesce(p_is_frivolous, false),
      appeal_decision_reason = v_clean_reason,
      appeal_decided_by = v_uid,
      appeal_decided_at = now(),
      status = 'appeal_decided',
      evidence_purge_after = now() + make_interval(days => v_retention_days),
      updated_at = now()
  where id = p_dispute_id
  returning * into v_dispute;

  perform public.apply_dispute_decision_effects(
    v_dispute,
    v_loan,
    v_uid,
    p_outcome,
    p_fault_party,
    p_suspension_days,
    v_clean_reason,
    coalesce(p_is_frivolous, false),
    coalesce(p_mark_item_lost, false)
  );

  -- Restore profile suspension if appeal overturned an earlier suspension and none remain active
  update public.profiles p
  set is_suspended = exists (
    select 1 from public.sanctions s
    where s.user_id = p.id
      and s.sanction_type in ('temp_suspension', 'ban')
      and s.lifted_at is null
      and s.starts_at <= now()
      and (s.ends_at is null or s.ends_at > now())
  ),
  updated_at = now()
  where p.id in (v_loan.lender_id, v_loan.borrower_id);

  insert into public.admin_audit_logs (admin_id, action, target_type, target_id, details)
  values (
    v_uid,
    'admin_decide_appeal',
    'dispute',
    v_dispute.id,
    jsonb_build_object(
      'loan_id', v_loan.id,
      'original_admin', v_dispute.decided_by,
      'appeal_outcome', p_outcome,
      'appeal_fault_party', p_fault_party,
      'suspension_days', p_suspension_days,
      'appeal_is_frivolous', coalesce(p_is_frivolous, false),
      'reason', v_clean_reason
    )
  );

  perform public.log_event(
    v_loan.id,
    'dispute_appeal_decided',
    'returned',
    'returned',
    v_uid,
    'admin',
    jsonb_build_object(
      'dispute_id', v_dispute.id,
      'appeal_outcome', p_outcome,
      'appeal_fault_party', p_fault_party
    )
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values
    (
      v_loan.borrower_id,
      'dispute_appeal_decided',
      'Appeal decision: ' || replace(p_outcome, '_', ' '),
      'Appeal ruling for "' || v_loan.item_title || '" (Fault: ' || p_fault_party || '). Reason: ' || v_clean_reason,
      'loan',
      v_loan.id
    ),
    (
      v_loan.lender_id,
      'dispute_appeal_decided',
      'Appeal decision: ' || replace(p_outcome, '_', ' '),
      'Appeal ruling for "' || v_loan.item_title || '" (Fault: ' || p_fault_party || '). Reason: ' || v_clean_reason,
      'loan',
      v_loan.id
    );

  return v_dispute;
end;
$$;

grant execute on function public.admin_decide_appeal(
  uuid, text, text, integer, text, boolean, boolean
) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Admin Dispute Rate Metrics, Retention Purge & Anonymized Account Deletion
-- ----------------------------------------------------------------------------
create or replace function public.admin_get_user_dispute_stats()
returns table (
  user_id uuid,
  total_loans bigint,
  disputes_opened bigint,
  disputes_against bigint,
  frivolous_count bigint,
  fault_count bigint,
  dispute_rate_pct numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can view per-user dispute rate statistics.'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  with loan_counts as (
    select u_id, count(*)::bigint as cnt
    from (
      select lender_id as u_id from public.loans
      union all
      select borrower_id as u_id from public.loans
    ) x
    group by u_id
  ),
  opened as (
    select
      opened_by as u_id,
      count(*)::bigint as opened_cnt,
      count(*) filter (
        where coalesce(case when status = 'appeal_decided' then appeal_is_frivolous else is_frivolous end, false)
      )::bigint as friv_cnt
    from public.loan_disputes
    group by opened_by
  ),
  against as (
    select
      against_user_id as u_id,
      count(*)::bigint as against_cnt
    from public.loan_disputes
    group by against_user_id
  ),
  faults as (
    select
      dispute_fault_user_id as u_id,
      count(*)::bigint as fault_cnt
    from public.loans
    where dispute_fault_user_id is not null
    group by dispute_fault_user_id
  )
  select
    p.id as user_id,
    coalesce(lc.cnt, 0) as total_loans,
    coalesce(o.opened_cnt, 0) as disputes_opened,
    coalesce(a.against_cnt, 0) as disputes_against,
    coalesce(o.friv_cnt, 0) as frivolous_count,
    coalesce(f.fault_cnt, 0) as fault_count,
    case
      when coalesce(lc.cnt, 0) = 0 then 0::numeric
      else round(((coalesce(o.opened_cnt, 0) + coalesce(a.against_cnt, 0))::numeric * 100.0) / lc.cnt, 1)
    end as dispute_rate_pct
  from public.profiles p
  left join loan_counts lc on lc.u_id = p.id
  left join opened o on o.u_id = p.id
  left join against a on a.u_id = p.id
  left join faults f on f.u_id = p.id
  where p.deleted_at is null
    and (coalesce(o.opened_cnt, 0) > 0 or coalesce(a.against_cnt, 0) > 0 or coalesce(f.fault_cnt, 0) > 0);
end;
$$;

grant execute on function public.admin_get_user_dispute_stats() to authenticated;

create or replace function public.purge_expired_dispute_evidence()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dispute public.loan_disputes;
  v_purged integer := 0;
begin
  for v_dispute in
    select *
    from public.loan_disputes
    where status in ('decided', 'appeal_decided')
      and evidence_purged_at is null
      and evidence_purge_after is not null
      and evidence_purge_after <= now()
    for update skip locked
  loop
    update public.loan_disputes
    set opener_photo_paths = '{}',
        respondent_photo_paths = '{}',
        evidence_purged_at = now(),
        updated_at = now()
    where id = v_dispute.id;

    -- Purge chat body text only if no other unpurged dispute exists on this loan
    if not exists (
      select 1 from public.loan_disputes d2
      where d2.loan_id = v_dispute.loan_id
        and d2.id <> v_dispute.id
        and d2.evidence_purged_at is null
    ) then
      update public.loan_messages
      set body_masked = '[Chat transcript purged after dispute retention period]'
      where loan_id = v_dispute.loan_id;
    end if;

    perform public.log_event(
      v_dispute.loan_id,
      'dispute_evidence_purged',
      'returned',
      'returned',
      null,
      'system',
      jsonb_build_object('dispute_id', v_dispute.id)
    );

    v_purged := v_purged + 1;
  end loop;

  return v_purged;
end;
$$;

revoke all on function public.purge_expired_dispute_evidence() from public, anon, authenticated;

-- Extend unified sweep to also lift expired temp suspensions & purge expired dispute evidence
create or replace function public.run_overdue_and_reminder_sweep(
  p_scope_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_schedule jsonb := public.get_policy_json(
    'reminder_schedule_hours',
    '{"before_due": [-24, 0], "after_due": [24, 72]}'::jsonb
  );
  v_before_h integer := abs(coalesce((v_schedule -> 'before_due' ->> 0)::integer, -24));
  v_due_h integer := coalesce((v_schedule -> 'before_due' ->> 1)::integer, 0);
  v_over_1_h integer := coalesce((v_schedule -> 'after_due' ->> 0)::integer, 24);
  v_over_2_h integer := coalesce((v_schedule -> 'after_due' ->> 1)::integer, 72);
  v_flag_days integer := public.get_policy_int('overdue_flag_to_admin_days', 7);
  v_loan public.loans;
  v_admin record;
  v_created integer := 0;
  v_row_count integer;
begin
  perform public.process_pending_attested_handovers();

  -- Auto-lift expired temp_suspension sanctions & unset profile suspension when clear
  update public.sanctions
  set lifted_at = now(),
      lift_reason = 'Temporary suspension period expired.'
  where sanction_type = 'temp_suspension'
    and lifted_at is null
    and ends_at is not null
    and ends_at <= now()
    and (p_scope_user_id is null or user_id = p_scope_user_id);

  update public.profiles p
  set is_suspended = false,
      updated_at = now()
  where p.is_suspended = true
    and p.deleted_at is null
    and (p_scope_user_id is null or p.id = p_scope_user_id)
    and not exists (
      select 1 from public.sanctions s
      where s.user_id = p.id
        and s.sanction_type in ('temp_suspension', 'ban')
        and s.lifted_at is null
        and s.starts_at <= now()
        and (s.ends_at is null or s.ends_at > now())
    )
    and exists (
      select 1 from public.sanctions s_old
      where s_old.user_id = p.id
        and s_old.sanction_type in ('temp_suspension', 'ban')
        and s_old.lift_reason = 'Temporary suspension period expired.'
    );

  if p_scope_user_id is null then
    perform public.purge_expired_dispute_evidence();
  end if;

  for v_loan in
    select l.*
    from public.loans l
    where l.status = 'handed_over'
      and l.due_at <= now() - make_interval(hours => v_due_h)
      and (p_scope_user_id is null or l.borrower_id = p_scope_user_id or l.lender_id = p_scope_user_id)
      and not exists (
        select 1
        from public.handovers h
        where h.loan_id = l.id
          and h.phase = 'pickup'
          and h.method = 'lender_attested'
          and h.confirmed_at is null
          and h.confirm_deadline > now()
      )
    for update of l skip locked
  loop
    update public.loans
    set status = 'overdue',
        updated_at = now()
    where id = v_loan.id;

    insert into public.sanctions (
      user_id,
      sanction_type,
      reason,
      source_type,
      loan_id,
      is_appealable
    )
    values (
      v_loan.borrower_id,
      'borrow_lock',
      'Automatic borrow lock: "' || v_loan.item_title || '" is overdue. Return the item to unlock borrowing.',
      'system',
      v_loan.id,
      false
    )
    on conflict (user_id, loan_id, sanction_type)
      where source_type = 'system' and sanction_type = 'borrow_lock' and loan_id is not null and lifted_at is null
    do nothing;

    perform public.log_event(
      v_loan.id,
      'overdue_borrow_lock_applied',
      'handed_over',
      'overdue',
      null,
      'system',
      jsonb_build_object('due_at', v_loan.due_at)
    );
  end loop;

  insert into public.sanctions (
    user_id,
    sanction_type,
    reason,
    source_type,
    loan_id,
    is_appealable
  )
  select
    l.borrower_id,
    'borrow_lock',
    'Automatic borrow lock: "' || l.item_title || '" is overdue. Return the item to unlock borrowing.',
    'system',
    l.id,
    false
  from public.loans l
  where l.status = 'overdue'
    and (p_scope_user_id is null or l.borrower_id = p_scope_user_id)
  on conflict (user_id, loan_id, sanction_type)
    where source_type = 'system' and sanction_type = 'borrow_lock' and loan_id is not null and lifted_at is null
  do nothing;

  for v_loan in
    select l.*
    from public.loans l
    where l.status in ('handed_over', 'overdue')
      and (p_scope_user_id is null or l.borrower_id = p_scope_user_id or l.lender_id = p_scope_user_id)
  loop
    if v_loan.status = 'handed_over'
       and v_loan.due_at > now()
       and v_loan.due_at <= now() + make_interval(hours => v_before_h) then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values (
        v_loan.borrower_id,
        'reminder_24h',
        'Return due within ' || v_before_h::text || ' hours',
        '"' || v_loan.item_title || '" is due back soon. Plan your QR return or request an extension.',
        'loan',
        v_loan.id
      )
      on conflict (user_id, ref_id, type)
      where ref_type = 'loan'
        and type in ('reminder_24h', 'reminder_due', 'reminder_overdue', 'reminder_overdue_1d', 'reminder_overdue_3d', 'admin_overdue_7d')
      do nothing;
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;
    end if;

    if v_loan.status = 'overdue' then
      insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
      values (
        v_loan.borrower_id,
        'reminder_due',
        'Return due now — Borrowing locked until returned',
        '"' || v_loan.item_title || '" reached its return deadline. New borrowing is paused until you complete the return.',
        'loan',
        v_loan.id
      )
      on conflict (user_id, ref_id, type)
      where ref_type = 'loan'
        and type in ('reminder_24h', 'reminder_due', 'reminder_overdue', 'reminder_overdue_1d', 'reminder_overdue_3d', 'admin_overdue_7d')
      do nothing;
      get diagnostics v_row_count = row_count;
      v_created := v_created + v_row_count;

      if now() >= v_loan.due_at + make_interval(hours => v_over_1_h) then
        insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
        values
          (
            v_loan.borrower_id,
            'reminder_overdue_1d',
            'Overdue (+1 day): Return "' || v_loan.item_title || '"',
            'Your loan is 1+ day overdue and your borrow lock remains active until returned.',
            'loan',
            v_loan.id
          ),
          (
            v_loan.lender_id,
            'reminder_overdue_1d',
            'Lent item 1+ day overdue',
            '"' || v_loan.item_title || '" is 1+ day past due. You can send a return nudge from Loan Detail.',
            'loan',
            v_loan.id
          )
        on conflict (user_id, ref_id, type)
        where ref_type = 'loan'
          and type in ('reminder_24h', 'reminder_due', 'reminder_overdue', 'reminder_overdue_1d', 'reminder_overdue_3d', 'admin_overdue_7d')
        do nothing;
        get diagnostics v_row_count = row_count;
        v_created := v_created + v_row_count;
      end if;

      if now() >= v_loan.due_at + make_interval(hours => v_over_2_h) then
        insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
        values
          (
            v_loan.borrower_id,
            'reminder_overdue_3d',
            'Urgent (+3 days overdue): Return "' || v_loan.item_title || '"',
            '"' || v_loan.item_title || '" is 3+ days overdue. Continued delay risks admin escalation at day ' || v_flag_days::text || '.',
            'loan',
            v_loan.id
          ),
          (
            v_loan.lender_id,
            'reminder_overdue_3d',
            'Lent item 3+ days overdue',
            '"' || v_loan.item_title || '" is 3+ days overdue. If unreturned at day ' || v_flag_days::text || ', admins will be flagged automatically.',
            'loan',
            v_loan.id
          )
        on conflict (user_id, ref_id, type)
        where ref_type = 'loan'
          and type in ('reminder_24h', 'reminder_due', 'reminder_overdue', 'reminder_overdue_1d', 'reminder_overdue_3d', 'admin_overdue_7d')
        do nothing;
        get diagnostics v_row_count = row_count;
        v_created := v_created + v_row_count;
      end if;

      if v_loan.admin_flagged_overdue_at is null
         and now() >= v_loan.due_at + make_interval(days => v_flag_days) then
        update public.loans
        set admin_flagged_overdue_at = now(),
            updated_at = now()
        where id = v_loan.id
          and admin_flagged_overdue_at is null;

        if found then
          perform public.log_event(
            v_loan.id,
            'overdue_flagged_to_admin',
            'overdue',
            'overdue',
            null,
            'system',
            jsonb_build_object('flag_days', v_flag_days, 'due_at', v_loan.due_at)
          );

          for v_admin in
            select id from public.profiles
            where role = 'admin' and deleted_at is null and is_suspended = false
          loop
            insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
            values (
              v_admin.id,
              'admin_overdue_7d',
              'Admin Alert: Loan ' || v_flag_days::text || '+ days overdue',
              '"' || v_loan.item_title || '" is ' || v_flag_days::text || '+ days overdue and flagged in the Admin queue.',
              'loan',
              v_loan.id
            )
            on conflict (user_id, ref_id, type)
            where ref_type = 'loan'
              and type in ('reminder_24h', 'reminder_due', 'reminder_overdue', 'reminder_overdue_1d', 'reminder_overdue_3d', 'admin_overdue_7d')
            do nothing;
            get diagnostics v_row_count = row_count;
            v_created := v_created + v_row_count;
          end loop;
        end if;
      end if;
    end if;
  end loop;

  return v_created;
end;
$$;

-- Extend delete_my_account() so closed disputes anonymize personal data while preserving outcomes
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

  select exists (
    select 1 from public.loans
    where (borrower_id = v_uid or lender_id = v_uid)
      and status in ('accepted', 'handed_over', 'overdue', 'disputed')
  ) or exists (
    select 1 from public.loan_disputes d
    where (d.opened_by = v_uid or d.against_user_id = v_uid)
      and d.status in ('open', 'awaiting_admin', 'appealed')
  ) into v_has_active_loans;

  if v_has_active_loans then
    raise exception 'Complete all active loans and open disputes/appeals before deleting your account.'
      using errcode = 'check_violation';
  end if;

  v_anon_email := 'deleted-' || replace(v_uid::text, '-', '') || '@poornima.edu.in';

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

  update public.loan_messages
  set body_masked = '[Message removed after account deletion]'
  where sender_id = v_uid;

  -- Anonymize personal dispute evidence/text for closed disputes while retaining outcomes
  update public.loan_disputes
  set description = public.mask_sensitive_contact_text(description),
      opener_photo_paths = case when opened_by = v_uid then '{}'::text[] else opener_photo_paths end,
      response_text = case when response_text is not null then public.mask_sensitive_contact_text(response_text) else null end,
      respondent_photo_paths = case when against_user_id = v_uid or responded_by = v_uid then '{}'::text[] else respondent_photo_paths end,
      appeal_reason = case when appealed_by = v_uid and appeal_reason is not null then '[Appeal reason redacted after account deletion]' else appeal_reason end,
      updated_at = now()
  where (opened_by = v_uid or against_user_id = v_uid or responded_by = v_uid or appealed_by = v_uid)
    and status in ('decided', 'appeal_decided');

  delete from public.wishlists where user_id = v_uid;
  delete from public.notifications where user_id = v_uid;
  delete from public.blocks where blocker_id = v_uid or blocked_id = v_uid;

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
