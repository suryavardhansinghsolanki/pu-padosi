# PU Padosi — Accountability Layer Architecture & Design (Phase A)

> **Status:** **PHASE A COMPLETE — Awaiting Approval (NO CODE WRITTEN YET)**  
> **Target Branch (on approval):** `feature/accountability`  
> **Core Principle:** *Make the right behaviour EASY and the wrong behaviour COSTLY, while staying FAIR and TRANSPARENT.*  
> **Honest Scope:** The application cannot physically recover items or money. It provides **verified evidence, Karma/access incentives, and a human-reviewed dispute process** — never compensation, insurance, or physical recovery guarantees.

---

## 1. What Currently Exists (Verified Codebase & Schema Inventory)

Inspection of `supabase/migrations/0001`–`0011`, `supabase/seed/0001_campus_config.sql`, `src/`, `scripts/`, and `e2e/`:

### 1.1 Auth, RBAC & Profile Isolation (`0001`, `0007`, `0010`, `0011`)
- **Domain Lock:** 3-layer `@poornima.edu.in` enforcement via `public.is_allowed_campus_email()`, `auth.users` triggers (`enforce_campus_email_before_auth_user`, `handle_new_auth_user`), and RLS helper `public.is_verified_campus_user()`.
- **Roles:** `profiles.role in ('student', 'admin')`, checked via `public.is_admin()`. Admin accounts are provisioned through `scripts/seed-admins.mjs` using local-only credentials.
- **Privacy & Audit:** `profiles` (`email`, `room_number`, flags) readable only by owner or `is_admin()`. `public_profiles` view projects public peer fields (`display_name`, `year_label`, `department_id`, `zone_id`, `karma_balance`, `avatar_path`). Migration `0010` added `public.admin_audit_logs` and `admin_list_profiles()` (logging `'view_user_directory'`). Migration `0007` added `delete_my_account()` blocking active loans and anonymizing PII.
- **Storage Buckets:** `listing-photos`, `handover-photos`, and `avatar-photos` (all private, strict MIME/size/path validation in `0010`/`0011`).

### 1.2 Listings, Requests & Loan State Machine (`0002`–`0004`, `0008`–`0010`)
- **`listings`:** Categories, condition, up to 3 compressed photos, `max_duration_hours`, `is_available`, `is_hidden`, `deleted_at`; extended in `0008` with `listing_mode` (`give_free`, `lend_free`, `lend_paid`, `sell`), `price_inr`, `is_lifetime`, `available_until` + `sync_expired_listings()`; extended in `0009` with `estimated_value_inr` (`1..100000`). Trigger `guard_listing_writes()` runs `contains_prohibited_item_terms()`.
- **`borrow_requests` & `request_offers`:** Protected by `guard_borrow_request_writes()` (`0010`) and atomic `accept_request_offer()` RPC.
- **`loans` (8 states):** `'requested'`, `'accepted'`, `'handed_over'`, `'returned'`, `'rejected'`, `'cancelled'`, `'overdue'`, `'disputed'`.
  - Partial unique index `uq_active_loan_per_listing` prevents two concurrent active loans (`accepted`, `handed_over`, `overdue`, `disputed`) on the same `listing_id`.
  - Direct client inserts/updates blocked by RLS; mutations flow through `request_listing_loan()`, `accept_request_offer()`, `transition_loan_status()`, `confirm_handover_qr()`, `resolve_loan_dispute()`, and `sync_my_loan_reminders()`.
- **QR Handovers (`handover_tokens` + `handovers`):**
  - 2-minute single-use HMAC-SHA256 signed QR payload using `private.app_secrets` (`qr_hmac_secret`).
  - `handovers` stores `(loan_id, phase)` with `lender_photo_path`, `borrower_photo_path`, timestamps, and `confirmed_at` (locked post-confirm in `0010`).

### 1.3 Notifications, Reminders & Cron (`0004`)
- `notifications` has a partial unique index `uq_notification_loan_reminder` deduplicating `'reminder_24h'`, `'reminder_due'`, and `'reminder_overdue'` per `(user_id, ref_id, type)`.
- **No `pg_cron` jobs exist today.** `sync_my_loan_reminders()` runs when a user opens `LoanDetailPage` (or triggers client-side sync): it flips `handed_over -> overdue` if `due_at < now()` and creates `reminder_24h`, `reminder_due`, and `reminder_overdue` simultaneously once `due_at <= now()`.

### 1.4 Karma, Badges & Safety (`0001`, `0005`, `0006`, `0010`)
- **`karma_ledger` (append-only via RLS):**
  - `starter_bonus`: `+50` (`complete_onboarding`)
  - `listing_bonus`: `+25` for first 2 listings (`trg_listing_karma_insert`)
  - `listing_bonus_reversed`: `-25` if deleted within 7 days unlent (`trg_listing_karma_clawback_*`)
  - `completed_lend`: `+10` (`trg_loan_returned_karma`, fires on transition `handed_over/overdue -> returned`)
  - `on_time_return`: `+5` (`returned_at <= due_at`) · `late_return`: `-5` (`returned_at > due_at`)
  - `dispute_penalty`: `-15` (`resolve_loan_dispute()`, revokes `trusted_lender`)
- **Badges (`user_badges`):** `first_lend`, `trusted_lender` (5+ completed lends, 0 `dispute_fault_user_id`), and dynamic `top_contributor` (top 10% 30-day Karma in `get_my_trust_summary()` / `get_campus_leaderboard()`).
- **Safety & Moderation:** `blocks` + `is_blocked_between()`, `loan_messages` (email & 7+ digit phone auto-masking in `mask_sensitive_contact_text()`), `reports` (max 5/hour), and `AdminPage.tsx` (`Users`, `Reports`, `Listings`, `Campus Config`).

### 1.5 Current Test & Branch State
- **Tests:** Vitest suite (`npm test`), `scripts/security-audit.mjs`, `scripts/verify-rls.mjs`, `supabase/tests/rls_isolation_test.sql`, and Playwright (`e2e/borrow-cycle.spec.ts`, currently mocked Supabase routes).
- **Git Tree:** Checked out on `main` with uncommitted working-tree edits (`0008`–`0011`, `DevelopersPage`, avatar upload, onboarding Day Scholar refinement, `CODE_REVIEW.md`).

---

## 2. Minimum Changes to Existing Loan State Machine & Tables

### 2.1 Loan State Machine (Preserve All 8 Status Strings — Only Add `returned -> disputed`)
We can deliver **every requirement** across Phases 1–6 while keeping the exact 8 `loans.status` values (`requested`, `accepted`, `handed_over`, `returned`, `rejected`, `cancelled`, `overdue`, `disputed`):

```mermaid
stateDiagram-v2
    [*] --> requested
    requested --> accepted: "Lender accepts (cap + block + tier checks)"
    requested --> rejected: "Lender rejects"
    requested --> cancelled: "Borrower cancels"
    accepted --> handed_over: "QR pickup OR Lender-attested pickup (24h confirm)"
    accepted --> cancelled: "Cancel (free w/ notice) OR Pickup No-Show (-5)"
    handed_over --> returned: "QR return (+10 lender, +5 borrower, unlocks dispute window)"
    handed_over --> overdue: "Server due_at passed (+borrow_lock sanction)"
    overdue --> returned: "Late QR return (+10 lender, -5 borrower, lifts overdue lock)"
    handed_over --> disputed: "Either party / Borrower disputes lender-attested"
    overdue --> disputed: "Either party opens dispute"
    returned --> disputed: "NEW: Dispute opened within 48h dispute_window"
    disputed --> returned: "Admin resolves dispute (optional appeal by 2nd admin)"
```

**Why keeping the 8 statuses is minimal and safe:**
1. **`lender_attested` fallback** does NOT invent a 9th loan status: it transitions `accepted -> handed_over` while setting `handovers.method = 'lender_attested'`, `handovers.confirm_deadline = now() + 24h`, and `handovers.confirmed_at = NULL` (which either the borrower confirms via tap, disputes into `disputed`, or `pg_cron` auto-confirms after `24h`). Overdue penalties and borrow locks are paused while an unconfirmed `lender_attested` pickup is within its `24h` dispute window.
2. **Pickup No-Show** transitions `accepted -> cancelled` via a dedicated checked RPC (`report_pickup_no_show()`), preserving existing `cancelled` semantics while logging `'pickup_no_show'` in `loan_events`, creating a `-5` Karma entry, and issuing a `sanctions` row.
3. **Only 1 new edge (`returned -> disputed`):** Needed for Phase 4 (`dispute_window_after_return = 48h`).
   - **Important Interaction & Race Fix:** Today `uq_active_loan_per_listing` enforces uniqueness on `listing_id WHERE status IN ('accepted', 'handed_over', 'overdue', 'disputed')`. When a loan `L1` moves to `returned`, `listings.is_available` becomes `true`. If someone requests/accepts a new loan `L2` on the same item *inside* `L1`'s 48h dispute window, `L1` moving `returned -> disputed` would violate `uq_active_loan_per_listing` unless guarded:
     - When `open_loan_dispute()` opens a dispute on `returned` loan `L1`, `listings.is_available` is forced `false` (`is_frozen_dispute = true`) and pending `'requested'` loans on that listing are blocked from pickup. If another loan `L2` is already `'accepted'` (not yet handed over), we either prevent concurrent `accepted` overlap or freeze the listing (`is_frozen_dispute`) so `L1` dispute resolution is never blocked by index collision while preventing any new `request_listing_loan` / `accept_request_offer` / pickup on the frozen listing.
   - Because `0005`'s `handle_loan_returned_karma()` only fires when `old.status IN ('handed_over', 'overdue')`, transitioning `disputed -> returned` on resolution will **never double-award** `+10` or `+5`!

### 2.2 Minimum Additive Changes to Existing Tables
- **`public.loans` (additive nullable/defaulted columns only):**
  - `accessories_snapshot jsonb not null default '[]'::jsonb` (copied from `listings.accessories`)
  - `extension_count integer not null default 0`
  - `last_nudged_at timestamptz`
  - `admin_flagged_overdue_at timestamptz`
  - `is_item_permanently_lost boolean not null default false` (so resolving a loss dispute does not falsely unlock listing availability)
- **`public.listings` (additive columns only):**
  - `accessories jsonb not null default '[]'::jsonb` (optional checklist tags defined by lender)
  - `min_borrower_tier text not null default 'new' check (in ('new', 'regular', 'trusted'))` (Phase 6)
  - `is_frozen_dispute boolean not null default false` (blocks new requests/pickups while a linked loan is in `disputed`)
- **`public.handovers` (additive columns only):**
  - `method text not null default 'qr' check (in ('qr', 'lender_attested'))`
  - `attested_at timestamptz`
  - `confirm_deadline timestamptz`
  - `confirmed_by text check (in ('qr', 'borrower_tap', 'auto_cron'))`
  - `lender_checklist jsonb not null default '[]'::jsonb`
  - `borrower_checklist jsonb not null default '[]'::jsonb`
- **`public.karma_ledger` (additive columns + immutability trigger):**
  - `entry_type text not null default 'award_penalty' check (in ('award_penalty', 'hold', 'release', 'forfeit'))`
  - `hold_group_id uuid` (links pickup `hold` with its single `release` or `forfeit` via unique index `(hold_group_id, entry_type) where hold_group_id is not null and entry_type in ('hold', 'release', 'forfeit')`)
  - Trigger `BEFORE UPDATE OR DELETE` rejecting all modifications so append-only invariant holds even against privileged mistakes.
- **`public.notifications`:**
  - Expand `uq_notification_loan_reminder` (or add a clean sibling unique index) so new reminder keys (`reminder_overdue_1d`, `reminder_overdue_3d`, `admin_overdue_7d`, `lender_attested_pending`) are strictly idempotent per `(user_id, ref_id, type)`.

---

## 3. What Will Be Added (Architecture by Phase)

### Phase 1 — Foundation (`feature/accountability` branch, New Migrations Only)
- **Tables:**
  1. `public.policy_config` (`key PK`, `value_json`, `value_type`, `description`, `updated_by`, `updated_at`) — admin-editable via audited RPC `admin_update_policy_config()`; readable by verified campus users for transparent UI limits.
  2. `public.loan_events` (`id`, `loan_id`, `actor_id`, `actor_role`, `event_type`, `from_status`, `to_status`, `metadata`, `created_at`) — strictly append-only (trigger blocks update/delete); RLS readable by loan participants or admins; written solely via `SECURITY DEFINER` helper `public.log_loan_event(...)`.
  3. **Audit Log:** Reuse + harden `0010`'s `public.admin_audit_logs` with an append-only `BEFORE UPDATE OR DELETE` immutability trigger and indexes on `(target_type, target_id, created_at desc)` and `(admin_id, created_at desc)` so both existing `admin_list_profiles()` and all accountability audit events live in one tamper-evident table.
  4. `public.sanctions` (`id`, `user_id`, `sanction_type` [`warning` | `karma_penalty` | `borrow_lock` | `temp_suspension` | `ban`], `reason`, `source_type` [`system` | `admin`], `issued_by`, `loan_id`, `dispute_id`, `starts_at`, `ends_at`, `lifted_at`, `lifted_by`, `lift_reason`, `is_appealable`, `created_at`). RLS: readable **only** by `user_id = auth.uid()` or `is_admin()`.
- **Karma Hold / Balance Semantics:**
  - `available_karma = sum(delta)` across all `karma_ledger` rows for user.
  - `held_karma = sum(-delta)` for `entry_type = 'hold'` rows whose `hold_group_id` has neither `'release'` nor `'forfeit'`.
  - `total_karma = available_karma + held_karma` (keeps `public_profiles` & leaderboard unaffected by temporary active holds until an admin actually rules a forfeit!).
  - When forfeited: borrower gets a `0`-delta `entry_type = 'forfeit'` marker closing the hold (locking `-S` permanently) and lender receives `+S` (`reason_code = 'stake_forfeit_award'`).
  - `ProfilePage` adds Available vs Held badges and `"Why did my Karma change?"` reason/type labels in the ledger list.
- **Helper RPCs:** `active_sanctions(user_id)` and `can_borrow(user_id)` returning exact block reasons, overdue counts, active borrow count, and available Karma (caller-or-admin restricted).

### Phase 2 — Handover Reliability
- **`public.loan_checkins`:** `(id, loan_id, phase, user_id, meetup_point_id, checked_in_at, unique(loan_id, phase, user_id))`.
  - RPC `check_in_at_meetup(p_loan_id, p_phase)` logs arrival, stamps server `now()`, notifies peer.
  - RPC `report_pickup_no_show(p_loan_id)` / `report_return_no_show(p_loan_id)`: verifies caller checked in, grace window elapsed, peer absent; race-safe via `SELECT ... FOR UPDATE`; deducts configurable `no_show` (`-5`) once, logs event, creates sanction, cancels un-picked-up loan.
  - Penalty-free cancellation check inside `transition_loan_status()`: no Karma penalty when cancelled with `>= cancellation_notice_hours` notice before meetup / before peer check-in.
- **Lender-Attested Handover Fallback:**
  - RPC `lender_attest_pickup(p_loan_id, p_photo_path, p_checklist)` moves `accepted -> handed_over`, marks `handovers.method = 'lender_attested'`, `confirm_deadline = now() + 24h`, notifies borrower.
  - RPC `borrower_respond_attested_pickup(p_loan_id, p_decision ['confirm'|'dispute'], p_photo_path, p_reason, p_checklist)`.
  - Scheduled sweep auto-confirms unresponded `lender_attested` handovers after `confirm_deadline` (`confirmed_by = 'auto_cron'`).
- **Accessories Checklist & Double-Booking Guard:** Snapshot `accessories` into `loans.accessories_snapshot`, validate `lender_checklist`/`borrower_checklist` on pickup & return, and re-verify listing availability + lock row before QR/attested pickup.

### Phase 3 — Return & Overdue Enforcement
- **Idempotent Scheduled Sweep (`run_overdue_and_reminder_sweep()`):**
  - Invoked on schedule via `pg_cron` (every 15 min) AND opportunistically scoped per-user inside `sync_my_loan_reminders()` on app open (works even if `pg_cron` is paused/unconfigured on free tier, zero duplicate notifications via unique indexes).
  - Handles: `due - 24h`, `due` (`handed_over -> overdue` + automatic `borrow_lock` sanction), `+1d` overdue, `+3d` overdue, `+7d` auto-flag (`loans.admin_flagged_overdue_at` + admin notification), plus Phase 2 `24h` auto-confirm and Phase 4 retention purge.
- **Overdue Borrow Lock & Return Reset:** `can_borrow()` blocks new borrow requests/acceptances whenever `overdue` loan count > 0 or `borrow_lock` sanction is active; return confirmation (`confirm_handover_qr(..., 'return')`) automatically lifts system overdue `borrow_lock` if no other loan is overdue.
- **One-Tap Nudge & Extension:**
  - `send_loan_nudge(p_loan_id)`: enforces `nudge_cooldown_hours` (`24h`).
  - `public.loan_extensions` + `request_loan_extension()` / `respond_loan_extension()`: enforces max `1` extension, max `+48h`, resets `overdue -> handed_over` & lifts lock if approved `new_due_at > now()`.
- **Caps & Tier Gate:** Concurrency-safe `FOR UPDATE` profile lock enforces `max_active_borrows = 2` and restricts users with `< new_user_loans_before_full_access (2)` completed returns to Low-tier items with a clear, friendly UI message.

### Phase 4 — Disputes & Appeals
- **`public.loan_disputes` + `dispute-evidence` private bucket:**
  - Tracks category (`damage`, `loss`, `missing_accessory`, `not_received`, `not_as_described`, `asked_for_money`, `other`), opener evidence, respondent defense + deadline (`48h`), SLA indicator, fixed admin outcome (`no_fault`, `warning`, `karma_penalty`, `temp_suspension`, `ban`), written reason, frivolous flag (`-10`), and single appeal (`appeal_decided_by <> decided_by` check constraint).
  - RPCs: `open_loan_dispute()`, `respond_to_loan_dispute()`, `admin_decide_dispute()`, `appeal_dispute_decision()`, `admin_decide_appeal()`, and audited `admin_get_dispute_chat(p_loan_id)`.
  - **Same Evidence Timeline UI** on `LoanDetailPage` (chronological `loan_events`, `handovers` photos + timestamps, checklist diff, handover method `qr` vs `lender_attested`, dispute submissions).
  - **Admin Queue Upgrade:** SLA countdown badge, per-user dispute/frivolous counts, paginated queue, written reason required on every ruling, one appeal routed strictly to a *different* admin.
  - **Retention & Account Deletion:** Purge storage photos/chat transcripts after `evidence_purge_after`, keeping dispute outcomes; account deletion anonymizes dispute parties without erasing outcomes.

### Phase 5 — Karma Stake (Deferred Until Q3 Approved)
- Reads item value tier & stake from `policy_config`; verifies `available_karma >= stake` at request, accept, AND pickup; moves stake to `'hold'` at pickup; auto-releases after clean `returned_at + 48h`; forfeits to lender only on admin-confirmed damage/loss ruling.

### Phase 6 — Trust Visibility, Sanction Ladder, Anti-Abuse & Money Safeguard
- **Public Reliability Card:** Safe `public_trust_stats` view/RPC (On-Time %, Completed Loans, Current Streak, Trust Tier `New`/`Regular`/`Trusted` — never dispute details or sanctions). Optional `listings.min_borrower_tier`.
- **Sanction Ladder & Appeals UI:** Active sanctions banner/card on `ProfilePage` with reason, end date, and `"Request Appeal"` button.
- **Anti-Farming & Rate Limits:** Block self-lending everywhere; cap positive lend/borrow Karma between the same pair at `2 loans / 30 days`; add server rate-limit checks on requests, disputes, nudges, appeals.
- **Money Safeguard:** Report reason `"Asked for money / payment"`; gentle non-blocking warning banner when payment patterns (`₹`, UPI, `paytm`, `gpay`, `send money`) are typed (subject to Open Question 5); first-borrow banner (`"Padosi is free. Never pay anyone. Report if asked."`); plain-language updates to `TermsPage` & `PrivacyPage` + disclaimer footer.

### Phase 7 — Hardening & Regression
- Dedicated RLS tests (`sanctions`, `loan_disputes`, `dispute-evidence`, `held` Karma, non-admin RPC rejection, admin self-role rejection, disputed-only chat access), time-travel & concurrency & abuse tests, Playwright E2E scenarios for all accountability flows, FK/filter indexes, admin queue pagination, and regression verification on `Home` & `Explore`.

---

## 4. Conflicts & Compatibility Analysis (Requires Approval Before Code)

| # | Existing Behavior | Accountability Layer Requirement | Conflict & Impact |
|---|---|---|---|
| **C1** | **Paid Rent / Sell Modes (`0008`) & `AddItemPage`:** Supports `lend_paid` (`Rent ₹X`) and `sell` (`Buy ₹X`), even though `TermsPage.tsx` L48 still says *"All loans on PU Padosi are 100% free. Charging rent, deposits, or late fees is prohibited."* | **Money Safeguard (Phase 6):** *"the app is free; no payments, deposits or escrow... report reason 'asked for money / payment'; warn when text has ₹/UPI/paytm/gpay/send money; first-borrow banner 'Padosi is free. Never pay anyone. Report if asked.'"* | Directly contradictory unless resolved: warning on `₹`/payment words and banning asking for money conflicts with `lend_paid`/`sell` UI modes. |
| **C2** | **Footer (`src/styles/theme.ts` L10-11):** `'PU Padosi • Poornima University Student Community (@poornima.edu.in) • Free Campus Resource Sharing'`. | **Footer Rule (Phase 6):** *"Keep the 'Not an official Poornima University service' footer."* | That disclaimer text does not currently exist in `theme.ts`; adding it changes the global footer on every screen. |
| **C3** | **Reminder Timing (`0004` L852-897):** `sync_my_loan_reminders()` fires `reminder_due` AND `reminder_overdue` simultaneously as soon as `due_at <= now()`. | **Schedule (Phase 3):** `due-24h`, `due`, `+1d`, `+3d` overdue, `+7d` admin auto-flag (no duplicate reminders). | Shifts `reminder_overdue` notification from `+0s` to `+1d` (and adds `+3d` & `+7d`), while keeping the immediate `handed_over -> overdue` status flip at `due_at`. |
| **C4** | **Admin Chat Read RLS (`0006` L430-444) & `admin_audit_logs` (`0010` L711):** Admins currently have unrestricted SELECT on all `loan_messages` with no dispute check and no audit entry. Prompt also names `admin_audit_log` (singular) vs `0010`'s `admin_audit_logs` (plural). | **Rule 6:** Admin chat read allowed **only for a disputed loan** and logged to audit log; append-only audit log. | Restricts existing admin chat SELECT policy (`0006`) to disputed loans only + audited RPC `admin_get_dispute_chat`. Also recommends reusing + hardening `admin_audit_logs` instead of creating a duplicate table. |
| **C5** | **Penalty-Free Accepted Cancellation (`0004` L421) & Post-Return Disputes (`0004` L444):** `accepted -> cancelled` always succeeds with 0 penalty; `returned -> disputed` is currently forbidden. | **No-Show / Late Cancel (Phase 2) & Dispute Window (Phase 4):** `accepted` cancel free only with `>= X` hours notice; `returned -> disputed` permitted within `48h`. | Adds a conditional `-5` penalty if cancelling late/no-show after check-in, and opens a 48h `returned -> disputed` path. |
| **C6** | **No Automated Cron (`0004`):** Project relies on app-open RPCs (`sync_my_loan_reminders`, `sync_expired_listings`). | **`pg_cron` jobs:** Auto-confirm `24h` lender-attested handovers, escalating reminders `+1d`/`+3d`, `+7d` admin flag, stake release at `+48h`, evidence purge. | Requires `pg_cron` enabled in Supabase (plus fallback sweep on app open so nothing stalls if `pg_cron` extension isn't active on Free Tier). |

---

## 5. Open Questions (Reply in One Message Before Phase 1)

1. **Who decides disputes? (Mandatory Q1)**  
   Should disputes and appeals be decided **only by the PU Padosi student admin team**, or should a **Poornima University staff/faculty member** also be involved?  
   *(Recommendation: Student admins decide disputes, with an enforced Postgres check requiring appeals to be reviewed by a **different admin** than the original decider.)*

2. **How many admins and which accounts? (Mandatory Q4)**  
   Different-admin appeals require at least 2 active admins (and a 3rd avoids bottlenecks if one admin is unavailable or part of a loan). Choose the administrator accounts locally and provision them with `scripts/seed-admins.mjs`.

3. **Confirm `policy_config` defaults + 4 unspecified operational numbers: (Mandatory Q2)**  
   - **Prompt defaults:** `handover_confirm_window = 24h`, `dispute_window_after_return = 48h`, `dispute_response_window = 48h`, `max_active_borrows = 2`, `new_user_loans_before_full_access = 2`, reminders `due-24h / due / +1d / +3d` (with immediate `overdue` status lock at `due_at`), `overdue_flag_to_admin = 7d`, `max_extensions = 1 (max +48h, lender approval)`, `nudge_cooldown = 24h`, `late_return = -5`, `no_show = -5`, `frivolous_dispute = -10`, `dispute_lost = -15`, same-pair Karma cap `2 loans / 30 days`.  
   - **Unspecified defaults needing your confirmation (or custom numbers):**
     - `cancellation_notice_hours` (penalty-free cancel notice): recommend **`2 hours`** (or anytime before the peer checks in at the meetup spot).
     - `pickup_checkin_grace_minutes` (wait time before reporting no-show): recommend **`30 minutes`**.
     - `closed_dispute_retention_days` (purge dispute photos/chat after resolution): recommend **`30 days`**.
     - `dispute_admin_sla_hours`: recommend **`48 hours`**.

4. **Item value tiers & Karma stake amounts for Phase 5: (Mandatory Q3)**  
   Because starter Karma is **50** (and users start in the Low tier for their first `2` returns), please confirm or adjust these proposed tiers based on `estimated_value_inr`:
   - **Low Tier (`₹0 – ₹500`, or value not entered):** Stake = **`5` Karma** *(accessible immediately with starter 50 Karma)*
   - **Medium Tier (`₹501 – ₹3,000`):** Stake = **`15` Karma** *(requires `2+` completed returns)*
   - **High Tier (`₹3,001 – ₹1,00,000`):** Stake = **`30` Karma** *(requires `2+` completed returns and `>= 30` available Karma)*

5. **Conflict Resolution — Existing Paid Rent (`lend_paid`) / Sell (`sell`) vs. Free-Only Money Safeguard (C1):**  
   How should `0008`'s Paid Rent / Sell UI work with the Money Safeguard?
   - **Option A:** Hide/remove `Paid Rent` and `Sell` in the UI (keep DB columns backward-compatible) and enforce 100% free sharing everywhere matching `TermsPage.tsx` and the `"Never pay anyone"` banner.
   - **Option B:** Keep `Paid Rent` and `Sell` in the UI, and scope `"Padosi is free / Never pay anyone"` warnings + `"Asked for money"` reports specifically to **Free Lend / Give Free / Ask-First** loans, while clarifying `TermsPage.tsx`.

6. **Footer Disclaimer, `pg_cron` Availability, Admin Chat Restriction & Git Branch (C2, C4, C6):**  
   - **Footer:** Confirm appending `• Not an official Poornima University service` to `theme.brand.footerLine`.
   - **Admin Chat Restriction:** Confirm narrowing existing `0006` admin chat read access strictly to **disputed loans** with mandatory `admin_audit_logs` entries (and reusing `admin_audit_logs` with immutability triggers).
   - **`pg_cron`:** Confirm whether `pg_cron` is enabled (or can be toggled) in your Supabase project; either way I will implement the scheduled job + an idempotent catch-up sweep so nothing fails if `pg_cron` isn't active.
   - **Git Branch (`Rule 2`):** Current `main` has uncommitted edits (`0008`–`0011`, avatars, developers page, onboarding fix, `CODE_REVIEW.md`). Confirm how to proceed before I create `feature/accountability`: should I branch `feature/accountability` carrying these current uncommitted changes into a clean baseline commit on the branch (leaving `main` untouched)?

---

## 6. Approved Decisions (Locked Baseline — 2026-12-12)

1. **Dispute Adjudication & Admins:** Student admin team only, provisioned locally through the admin seed script. Appeals are strictly enforced in Postgres so they must be decided by a **different admin** (`appeal_decided_by <> decided_by`) and admins cannot judge their own loans.
2. **Accountability Defaults (`policy_config`):**
   - `handover_confirm_window_hours = 24` · `dispute_window_after_return_hours = 48` · `dispute_response_window_hours = 48`
   - `max_active_borrows = 2` · `new_user_loans_before_full_access = 2`
   - `reminder_schedule_hours = {"before_due": [-24, 0], "after_due": [24, 72]}` (`due-24h`, `due`, `+1d`, `+3d`) · `overdue_flag_to_admin_days = 7`
   - `max_extensions = 1` (`max_extension_hours = 48`, lender approval required) · `nudge_cooldown_hours = 24`
   - Penalties: `karma_late_return = -5`, `karma_no_show = -5`, `karma_frivolous_dispute = -10`, `karma_dispute_lost = -15`
   - `same_pair_karma_cap_count = 2` per `same_pair_karma_cap_days = 30`
   - Operational defaults ("easy right behaviour, costly wrong behaviour"):
     - `cancellation_notice_hours = 2` (or anytime free before peer checks in at meetup point; late ghosting/cancel after peer waited incurs `-5`)
     - `pickup_checkin_grace_minutes = 30`
     - `closed_dispute_retention_days = 30`
     - `dispute_admin_sla_hours = 48`
3. **Item Value Tiers & Karma Stakes (`policy_config`, enforced in Phase 5):**
   - **Low Tier (`₹0 – ₹500`, or unspecified):** Stake = `5` Karma *(open to new users immediately on starter `50` Karma)*
   - **Medium Tier (`₹501 – ₹3,000`):** Stake = `15` Karma *(unlocked after `2` completed returns)*
   - **High Tier (`₹3,001 – ₹1,00,000`):** Stake = `30` Karma *(unlocked after `2` completed returns; paired with `-15` dispute penalty gives `45` total Karma cost on confirmed damage/loss)*
4. **Paid Rent / Sell (`0008`):** Keep `lend_paid` and `sell` modes intact. Scope `"Padosi is free / Never pay anyone"` and `"Asked for money / payment"` safeguards strictly to **free listings (`give_free` / `lend_free`) and Ask-First loans**, plus clarify Free vs Lender-Set Rent/Sale in `TermsPage.tsx`.
5. **Footer, Admin Chat Audit & Cron:**
   - Append `• Not an official Poornima University service` to `theme.brand.footerLine` (in Phase 6 Terms/Legal update so existing behavior doesn't churn prematurely).
   - Restrict admin `loan_messages` access solely to disputed loans logged in `admin_audit_logs` (with append-only immutability triggers).
   - Schedule `pg_cron` jobs cleanly where supported + mirror with idempotent catch-up sweep on app open.
   - Branch `feature/accountability` created from current tree, leaving `main` completely untouched.
