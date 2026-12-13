-- ============================================================================
-- PU Padosi - Accountability Layer Phase 3: Return & Overdue Enforcement
-- Features:
--   1. Idempotent escalating reminder sweep (due-24h, due, +1d, +3d, +7d flag)
--      run via pg_cron AND per-user app-open catch-up (sync_my_loan_reminders)
--   2. Automatic borrow_lock sanction on overdue + auto-lift upon return
--   3. Policy-driven late-return Karma penalty (-5 default, applied once)
--   4. Lender Nudge (cooldown enforced) & Borrower Extension (1x, <=48h, lender approval)
--   5. Active borrow cap (max_active_borrows = 2) with row lock & new-user tier gate
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend Loans & Create Loan Extensions Table + Unique Dedupe Indexes
-- ----------------------------------------------------------------------------
alter table public.loans
  add column if not exists last_nudged_at timestamptz,
  add column if not exists extension_count integer not null default 0 check (extension_count >= 0),
  add column if not exists admin_flagged_overdue_at timestamptz;

create index if not exists idx_loans_admin_flagged_overdue
  on public.loans(admin_flagged_overdue_at desc)
  where admin_flagged_overdue_at is not null;

create table if not exists public.loan_extensions (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete cascade,
  requested_by uuid not null references public.profiles(id) on delete cascade,
  requested_hours integer not null check (requested_hours >= 1 and requested_hours <= 336),
  previous_due_at timestamptz not null,
  requested_due_at timestamptz not null,
  reason text not null default '' check (char_length(reason) <= 400),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  responded_by uuid references public.profiles(id) on delete set null,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint loan_extensions_due_check check (requested_due_at > previous_due_at)
);

create index if not exists idx_loan_extensions_loan_created
  on public.loan_extensions(loan_id, created_at desc);

create index if not exists idx_loan_extensions_requested_by
  on public.loan_extensions(requested_by);

create unique index if not exists uq_pending_loan_extension_per_loan
  on public.loan_extensions(loan_id)
  where status = 'pending';

alter table public.loan_extensions enable row level security;

drop policy if exists "Loan participants or admins read extensions" on public.loan_extensions;
create policy "Loan participants or admins read extensions"
  on public.loan_extensions for select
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
  );

-- Expand reminder dedupe index across escalating reminder phases & admin 7d flag
drop index if exists public.uq_notification_loan_reminder;
create unique index if not exists uq_notification_loan_reminder
  on public.notifications(user_id, ref_id, type)
  where ref_type = 'loan'
    and type in (
      'reminder_24h',
      'reminder_due',
      'reminder_overdue',
      'reminder_overdue_1d',
      'reminder_overdue_3d',
      'admin_overdue_7d'
    );

-- Prevent duplicate active system borrow_lock sanctions per loan under concurrency
create unique index if not exists uq_active_system_borrow_lock_per_loan
  on public.sanctions(user_id, loan_id, sanction_type)
  where source_type = 'system'
    and sanction_type = 'borrow_lock'
    and loan_id is not null
    and lifted_at is null;

-- ----------------------------------------------------------------------------
-- 2. Upgrade Return Karma Trigger to Use policy_config & Auto-Lift Overdue Lock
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
  v_late_penalty integer := public.get_policy_int('karma_late_return', -5);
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

  -- Borrower: +5 if returned on or before due_at, configurable penalty (default -5) if late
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
  elsif v_late_penalty < 0 then
    insert into public.karma_ledger (user_id, delta, reason_code, description, ref_type, ref_id)
    values (
      new.borrower_id,
      v_late_penalty,
      'late_return',
      'Late return of "' || new.item_title || '" (' || v_late_penalty::text || ' Karma).',
      'loan',
      new.id
    )
    on conflict (user_id, reason_code, ref_id) where ref_id is not null
    do nothing;
  end if;

  -- Lift system overdue borrow_lock when borrower has no remaining overdue loans
  if not exists (
    select 1
    from public.loans
    where borrower_id = new.borrower_id
      and id <> new.id
      and status = 'overdue'
  ) then
    update public.sanctions
    set lifted_at = now(),
        lift_reason = 'All overdue items returned.'
    where user_id = new.borrower_id
      and source_type = 'system'
      and sanction_type = 'borrow_lock'
      and lifted_at is null;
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

-- ----------------------------------------------------------------------------
-- 3. Unified Idempotent Overdue, Reminder, Borrow Lock & 7d Admin Flag Engine
-- ----------------------------------------------------------------------------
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
  -- First auto-confirm any lender_attested handovers whose 24h window elapsed
  perform public.process_pending_attested_handovers();

  -- 1. Flip newly past-due loans to overdue (pausing while unconfirmed lender_attested is in 24h window)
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

  -- Ensure any pre-existing overdue loans also carry an active system borrow_lock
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

  -- 2. Send idempotent escalating notifications + 7d admin auto-flag
  for v_loan in
    select l.*
    from public.loans l
    where l.status in ('handed_over', 'overdue')
      and (p_scope_user_id is null or l.borrower_id = p_scope_user_id or l.lender_id = p_scope_user_id)
  loop
    -- due - 24h reminder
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

    -- Skip overdue/due notices only if unconfirmed lender_attested is still inside 24h dispute window
    if v_loan.status = 'overdue' then
      -- due time reminder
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

      -- +1d overdue reminder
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

      -- +3d overdue reminder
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

      -- +7d auto-flag to admin queue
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

revoke all on function public.run_overdue_and_reminder_sweep(uuid) from public, anon, authenticated;

create or replace function public.sync_my_loan_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_verified_campus_user() then
    return 0;
  end if;

  return public.run_overdue_and_reminder_sweep(v_uid);
end;
$$;

grant execute on function public.sync_my_loan_reminders() to authenticated;

-- ----------------------------------------------------------------------------
-- 4. One-Tap Lender Nudge (Cooldown) & Borrower Request Extension (1x, <=48h)
-- ----------------------------------------------------------------------------
create or replace function public.send_loan_nudge(
  p_loan_id uuid
)
returns public.loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_cooldown_hours integer := public.get_policy_int('nudge_cooldown_hours', 24);
  v_next_allowed timestamptz;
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

  if v_loan.lender_id <> v_uid then
    raise exception 'Only the lender can nudge the borrower on this loan.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'You can only nudge during an active or overdue handover.' using errcode = 'check_violation';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Action blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.last_nudged_at is not null then
    v_next_allowed := v_loan.last_nudged_at + make_interval(hours => v_cooldown_hours);
    if now() < v_next_allowed then
      raise exception 'Nudge cooldown active. Next nudge available after %.', to_char(v_next_allowed at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
        using errcode = 'check_violation';
    end if;
  end if;

  update public.loans
  set last_nudged_at = now(),
      updated_at = now()
  where id = p_loan_id
  returning * into v_loan;

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_loan.borrower_id,
    'return_nudge',
    'Friendly return reminder',
    'Your lender sent a return nudge for "' || v_loan.item_title || '". Coordinate your return meetup soon.',
    'loan',
    v_loan.id
  );

  perform public.log_event(
    v_loan.id,
    'lender_nudged_borrower',
    v_loan.status,
    v_loan.status,
    v_uid,
    'lender',
    jsonb_build_object('cooldown_hours', v_cooldown_hours)
  );

  return v_loan;
end;
$$;

grant execute on function public.send_loan_nudge(uuid) to authenticated;

create or replace function public.request_loan_extension(
  p_loan_id uuid,
  p_extra_hours integer,
  p_reason text default ''
)
returns public.loan_extensions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_loan public.loans;
  v_ext public.loan_extensions;
  v_max_ext integer := public.get_policy_int('max_extensions', 1);
  v_max_hours integer := public.get_policy_int('max_extension_hours', 48);
  v_new_due timestamptz;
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

  if v_loan.borrower_id <> v_uid then
    raise exception 'Only the borrower can request a due-date extension.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Extensions can only be requested on active or overdue loans.' using errcode = 'check_violation';
  end if;

  if public.is_blocked_between(v_loan.lender_id, v_loan.borrower_id) then
    raise exception 'Action blocked because one participant blocked the other.' using errcode = 'insufficient_privilege';
  end if;

  if v_loan.extension_count >= v_max_ext then
    raise exception 'Extension limit reached (%/% allowed per loan).', v_loan.extension_count, v_max_ext
      using errcode = 'check_violation';
  end if;

  if p_extra_hours is null or p_extra_hours < 1 or p_extra_hours > v_max_hours then
    raise exception 'Extension must be between 1 and % hours.', v_max_hours
      using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.loan_extensions
    where loan_id = p_loan_id and status = 'pending'
  ) then
    raise exception 'An extension request is already pending lender approval.'
      using errcode = 'check_violation';
  end if;

  v_new_due := greatest(v_loan.due_at, now()) + make_interval(hours => p_extra_hours);

  insert into public.loan_extensions (
    loan_id,
    requested_by,
    requested_hours,
    previous_due_at,
    requested_due_at,
    reason
  )
  values (
    p_loan_id,
    v_uid,
    p_extra_hours,
    v_loan.due_at,
    v_new_due,
    btrim(coalesce(p_reason, ''))
  )
  returning * into v_ext;

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_loan.lender_id,
    'extension_requested',
    'Return extension requested (+' || p_extra_hours::text || 'h)',
    'Borrower asked for +' || p_extra_hours::text || 'h extra time on "' || v_loan.item_title || '". Approve or decline in Loan Detail.',
    'loan',
    v_loan.id
  );

  perform public.log_event(
    v_loan.id,
    'extension_requested',
    v_loan.status,
    v_loan.status,
    v_uid,
    'borrower',
    jsonb_build_object(
      'extension_id', v_ext.id,
      'requested_hours', p_extra_hours,
      'requested_due_at', v_new_due
    )
  );

  return v_ext;
end;
$$;

grant execute on function public.request_loan_extension(uuid, integer, text) to authenticated;

create or replace function public.respond_loan_extension(
  p_extension_id uuid,
  p_approve boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ext public.loan_extensions;
  v_loan public.loans;
  v_max_ext integer := public.get_policy_int('max_extensions', 1);
  v_prev_status text;
begin
  if v_uid is null or not public.is_verified_campus_user() then
    raise exception 'Verified campus authentication required.' using errcode = 'insufficient_privilege';
  end if;

  select * into v_ext
  from public.loan_extensions
  where id = p_extension_id
  for update;

  if not found then
    raise exception 'Extension request not found.' using errcode = 'no_data_found';
  end if;

  select * into v_loan
  from public.loans
  where id = v_ext.loan_id
  for update;

  if not found then
    raise exception 'Loan not found.' using errcode = 'no_data_found';
  end if;

  if v_loan.lender_id <> v_uid then
    raise exception 'Only the lender can respond to this extension request.' using errcode = 'insufficient_privilege';
  end if;

  if v_ext.status <> 'pending' then
    raise exception 'This extension request has already been processed.' using errcode = 'check_violation';
  end if;

  if v_loan.status not in ('handed_over', 'overdue') then
    raise exception 'Cannot modify due date on a closed or disputed loan.' using errcode = 'check_violation';
  end if;

  if not p_approve then
    update public.loan_extensions
    set status = 'declined',
        responded_by = v_uid,
        responded_at = now()
    where id = p_extension_id
    returning * into v_ext;

    perform public.log_event(
      v_loan.id,
      'extension_declined',
      v_loan.status,
      v_loan.status,
      v_uid,
      'lender',
      jsonb_build_object('extension_id', v_ext.id)
    );

    insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
    values (
      v_loan.borrower_id,
      'extension_declined',
      'Extension request declined',
      'Lender declined the due-date extension for "' || v_loan.item_title || '". Please return on time.',
      'loan',
      v_loan.id
    );

    return jsonb_build_object('extension', to_jsonb(v_ext), 'loan', to_jsonb(v_loan));
  end if;

  if v_loan.extension_count >= v_max_ext then
    raise exception 'Loan already used all allowed extensions.' using errcode = 'check_violation';
  end if;

  update public.loan_extensions
  set status = 'approved',
      responded_by = v_uid,
      responded_at = now()
  where id = p_extension_id
  returning * into v_ext;

  v_prev_status := v_loan.status;

  update public.loans
  set extension_count = extension_count + 1,
      due_at = v_ext.requested_due_at,
      status = case
        when status = 'overdue' and v_ext.requested_due_at > now() then 'handed_over'
        else status
      end,
      updated_at = now()
  where id = v_loan.id
  returning * into v_loan;

  if v_prev_status = 'overdue' and v_loan.status = 'handed_over' then
    if not exists (
      select 1 from public.loans
      where borrower_id = v_loan.borrower_id
        and id <> v_loan.id
        and status = 'overdue'
    ) then
      update public.sanctions
      set lifted_at = now(),
          lift_reason = 'Due date extended by lender.'
      where user_id = v_loan.borrower_id
        and source_type = 'system'
        and sanction_type = 'borrow_lock'
        and lifted_at is null;
    end if;
  end if;

  perform public.log_event(
    v_loan.id,
    'extension_approved',
    v_prev_status,
    v_loan.status,
    v_uid,
    'lender',
    jsonb_build_object('extension_id', v_ext.id, 'new_due_at', v_loan.due_at)
  );

  insert into public.notifications (user_id, type, title, body, ref_type, ref_id)
  values (
    v_loan.borrower_id,
    'extension_approved',
    'Extension approved (+' || v_ext.requested_hours::text || 'h)',
    'Lender approved your extension for "' || v_loan.item_title || '".',
    'loan',
    v_loan.id
  );

  return jsonb_build_object('extension', to_jsonb(v_ext), 'loan', to_jsonb(v_loan));
end;
$$;

grant execute on function public.respond_loan_extension(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. Server-Enforced Borrow Gate (Overdue Lock + Active Cap 2 + New-User Tier)
-- ----------------------------------------------------------------------------
create or replace function public.assert_borrow_eligible(
  p_borrower_id uuid,
  p_estimated_value_inr integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_blocking public.sanctions;
  v_overdue_cnt integer := 0;
  v_active_cnt integer := 0;
  v_completed_cnt integer := 0;
  v_max_active integer := public.get_policy_int('max_active_borrows', 2);
  v_min_returns integer := public.get_policy_int('new_user_loans_before_full_access', 2);
  v_low_max integer := public.get_policy_int('low_tier_max_value_inr', 500);
begin
  -- Serialize concurrent borrow requests/acceptances per borrower
  select * into v_profile
  from public.profiles
  where id = p_borrower_id
  for update;

  if not found
     or not public.is_allowed_campus_email(v_profile.email)
     or v_profile.deleted_at is not null
     or v_profile.is_suspended
     or not v_profile.onboarding_completed then
    raise exception 'Complete campus onboarding with an active @poornima.edu.in account to borrow.'
      using errcode = 'insufficient_privilege';
  end if;

  -- Sync borrower's own overdue transitions & auto-locks right before checking eligibility
  perform public.run_overdue_and_reminder_sweep(p_borrower_id);

  select count(*)::integer into v_overdue_cnt
  from public.loans
  where borrower_id = p_borrower_id
    and status = 'overdue';

  if v_overdue_cnt > 0 then
    raise exception 'Borrowing is locked while you have % overdue loan(s). Return the overdue item first to unlock borrowing.', v_overdue_cnt
      using errcode = 'check_violation';
  end if;

  select * into v_blocking
  from public.sanctions
  where user_id = p_borrower_id
    and lifted_at is null
    and starts_at <= now()
    and (ends_at is null or ends_at > now())
    and sanction_type in ('borrow_lock', 'temp_suspension', 'ban')
  order by created_at desc
  limit 1;

  if found then
    raise exception '%', v_blocking.reason using errcode = 'check_violation';
  end if;

  select count(*)::integer into v_active_cnt
  from public.loans
  where borrower_id = p_borrower_id
    and status in ('accepted', 'handed_over', 'overdue', 'disputed');

  if v_active_cnt >= v_max_active then
    raise exception 'Active borrow cap reached (%/% active loans). Complete a return before borrowing another item.', v_active_cnt, v_max_active
      using errcode = 'check_violation';
  end if;

  if p_estimated_value_inr is not null and p_estimated_value_inr > v_low_max then
    select count(*)::integer into v_completed_cnt
    from public.loans
    where borrower_id = p_borrower_id
      and status = 'returned';

    if v_completed_cnt < v_min_returns then
      raise exception 'New members with fewer than % completed returns can only borrow items valued up to ₹%. Complete % more return(s) on Low-tier items first.', v_min_returns, v_low_max, (v_min_returns - v_completed_cnt)
        using errcode = 'check_violation';
    end if;
  end if;
end;
$$;

revoke all on function public.assert_borrow_eligible(uuid, integer) from public, anon, authenticated;

-- Wire assert_borrow_eligible into request_listing_loan, accept_request_offer,
-- transition_loan_status (on accept), and borrow_requests INSERT trigger.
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

  -- Enforce overdue lock, sanctions, max_active_borrows & new-user tier gate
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
    perform 1 from public.listings where id = v_offer.listing_id for update;
    if exists (
      select 1 from public.loans
      where listing_id = v_offer.listing_id
        and status in ('accepted', 'handed_over', 'overdue', 'disputed')
    ) then
      raise exception 'The linked item is already in an active loan.' using errcode = 'check_violation';
    end if;

    select estimated_value_inr, coalesce(accessories, '[]'::jsonb)
    into v_est_value, v_accessories
    from public.listings
    where id = v_offer.listing_id;
  end if;

  -- Enforce borrower cap, overdue lock, sanctions & new-user tier atomically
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
      perform 1 from public.listings where id = v_loan.listing_id for update;
      if exists (
        select 1 from public.loans
        where listing_id = v_loan.listing_id
          and id <> v_loan.id
          and status in ('accepted', 'handed_over', 'overdue', 'disputed')
      ) then
        raise exception 'This item already has another active loan.' using errcode = 'check_violation';
      end if;
    end if;

    -- Re-verify borrower cap / overdue lock at acceptance time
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
      update public.listings set is_available = true, updated_at = now() where id = v_loan.listing_id;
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
    update public.loans
    set status = 'disputed',
        dispute_reason = nullif(btrim(coalesce(p_reason, '')), ''),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    v_notify_user := case when v_uid = v_loan.borrower_id then v_loan.lender_id else v_loan.borrower_id end;
    v_notify_title := 'Loan marked disputed';
    v_notify_body := 'An issue was raised on "' || v_loan.item_title || '". Admins can review it.';

  elsif v_loan.status = 'disputed' and p_next_status = 'returned' and v_is_admin then
    update public.loans
    set status = 'returned',
        returned_at = coalesce(returned_at, now()),
        updated_at = now()
    where id = p_loan_id
    returning * into v_loan;

    if v_loan.listing_id is not null then
      update public.listings set is_available = true, updated_at = now() where id = v_loan.listing_id;
    end if;

    if not exists (
      select 1 from public.loans
      where borrower_id = v_loan.borrower_id
        and id <> v_loan.id
        and status = 'overdue'
    ) then
      update public.sanctions
      set lifted_at = now(),
          lift_reason = 'Dispute resolved and loan closed.'
      where user_id = v_loan.borrower_id
        and source_type = 'system'
        and sanction_type = 'borrow_lock'
        and lifted_at is null;
    end if;

    v_notify_user := v_loan.borrower_id;
    v_notify_title := 'Dispute resolved';
    v_notify_body := 'An admin closed the dispute for "' || v_loan.item_title || '".';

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

-- Guard Ask-First open borrow request creation against overdue locks & max_active_borrows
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

  if tg_op = 'INSERT' and not v_is_rpc and auth.uid() is not null then
    perform public.assert_borrow_eligible(new.borrower_id, null);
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

-- ----------------------------------------------------------------------------
-- 6. Schedule Unified Campus Sweep via pg_cron (Safe When Extension Inactive)
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pu_padosi_auto_confirm_attested') then
      perform cron.unschedule('pu_padosi_auto_confirm_attested');
    end if;
    if exists (select 1 from cron.job where jobname = 'pu_padosi_accountability_sweep') then
      perform cron.unschedule('pu_padosi_accountability_sweep');
    end if;
    perform cron.schedule(
      'pu_padosi_accountability_sweep',
      '*/15 * * * *',
      $cron$select public.run_overdue_and_reminder_sweep(null);$cron$
    );
  end if;
exception when others then
  null;
end
$$;
