# PU Padosi — System Architecture, Data Model & Security Model

> Updated through Accountability Layer Phases 1–7 and Advisor/RLS Hardening (`0001`–`0020`, live on `main`).

---

## 1. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Client (React + Vite + TypeScript + PWA on Vercel)"]
        UI["Responsive Mobile/Desktop UI\n(Tailwind + Navy/Gold Theme)"]
        Val["Zod Input Validation\n& @poornima.edu.in Check"]
        QR["QR Generator (qrcode)\n& Camera Scanner (html5-qrcode)"]
        Img["Image Compression\n(browser-image-compression <= 300KB)"]
    end

    subgraph Supabase["Supabase Free Tier"]
        Auth["Supabase Auth\n(6-Digit Email OTP + Domain Hook)"]
        DB["Postgres + RLS\n(Tables, Triggers, RPC Functions)"]
        RT["Supabase Realtime\n(Live Requests, Loan Chat, Notifications)"]
        Storage["Supabase Storage\n(Item Photos & Private Handover Photos)"]
        Logic["Postgres RPCs + Triggers\n(pg_cron for scheduled jobs when enabled)"]
    end

    Resend["Resend Free Tier\n(Custom SMTP for OTP Emails)"]

    UI --> Val --> Auth
    Auth --> Resend
    UI <--> DB
    UI <--> RT
    Img --> Storage
    QR <--> Logic
    Logic --> DB
```

The app has no separate application server. The browser uses the public Supabase anon key; Postgres Row Level Security, RPCs, and triggers enforce access and state changes. SMTP is a configurable external delivery service for Auth email.

---

## 2. Core Data Model (Implemented across Migrations `0001`–`0020`)

```mermaid
erDiagram
    profiles ||--o{ listings : owns
    profiles ||--o{ borrow_requests : posts
    profiles ||--o{ request_offers : makes
    profiles ||--o{ karma_ledger : earns
    profiles ||--o{ user_badges : holds
    profiles ||--o{ blocks : initiates
    profiles ||--o{ reports : submits

    zones ||--o{ profiles : locates
    departments ||--o{ profiles : belongs_to
    meetup_points ||--o{ loans : meets_at

    listings ||--o{ loans : lent_in
    listings ||--o{ wishlists : saved_in
    borrow_requests ||--o{ request_offers : receives

    loans ||--o{ handovers : verifies
    loans ||--o{ loan_messages : discusses
    profiles ||--o{ sanctions : receives
    loans ||--o{ loan_events : logs
    loans ||--o{ loan_checkins : records
    handovers ||--o{ handover_tokens : verified_by
```

### Implemented Tables & Views
1. **Config Tables (Admin-editable, Verified-read):**
   - `zones` (`id`, `name`, `slug`, `is_active`, `sort_order`)
   - `departments` (`id`, `faculty`, `program`, `label`, `is_active`, `sort_order`)
   - `meetup_points` (`id`, `name`, `description`, `is_active`, `sort_order`)
   - `policy_config` (`key`, `value_json`, `description`, `updated_at`) — server-enforced Accountability limits & windows
2. **Identity & RBAC:**
   - `profiles` (`id` = `auth.users.id`, `email`, `display_name`, `role` [`student`|`admin`], `year_label`, `admission_year`, `zone_id`, `department_id`, `room_number` [private], `avatar_path`, `is_adult_confirmed`, `terms_accepted_at`, `onboarding_completed`, `is_suspended`, `deleted_at`, `created_at`)
   - `public_profiles` **security-invoker view** (`WITH (security_invoker = true)` reading `get_safe_public_profiles()`) exposing **only** safe public columns (`id`, `display_name`, `year_label`, `department_id`, `zone_id`, `onboarding_completed`, `created_at`, `karma_balance`, `avatar_path`) for verified campus users — never `email`, `room_number`, or private flags
3. **Catalog & Requests:**
   - `listings` (`id`, `owner_id`, `title`, `category`, `description`, `condition`, `listing_mode`, `price_inr`, `estimated_value_inr`, `is_lifetime`, `available_until`, `accessories`, `photo_paths[]`, `max_duration_hours`, `is_available`, `is_hidden`, `created_at`, `deleted_at`)
   - `wishlists` (`user_id`, `listing_id`, `created_at`)
   - `borrow_requests` (`id`, `borrower_id`, `title`, `category`, `notes`, `needed_from`, `needed_until`, `zone_id`, `meetup_point_id`, `status`, `created_at`)
   - `request_offers` (`id`, `request_id`, `lender_id`, `listing_id`, `meetup_point_id`, `message`, `status`, `created_at`)
4. **Loans, QR Handovers, Check-ins & Chat:**
   - `loans` (`id`, `listing_id`, `request_id`, `lender_id`, `borrower_id`, `item_title`, `meetup_point_id`, `borrower_note`, `estimated_value_inr`, `accessories_snapshot`, `status`, `due_at`, `accepted_at`, `handed_over_at`, `returned_at`, `dispute_reason`, `cancelled_by`, `cancelled_at`, `cancellation_reason`, `created_at`)
   - `handover_tokens` (`id`, `loan_id`, `phase` [`pickup`|`return`], `nonce_hash`, `expires_at`, `used_at`, `issued_by`)
   - `handovers` (`id`, `loan_id`, `phase`, `method`, `attested_at`, `confirm_deadline`, `confirmed_by`, `lender_photo_path`, `borrower_photo_path`, `lender_checklist`, `borrower_checklist`, `lender_photo_angles`, `borrower_photo_angles`, `confirmed_at`)
   - `loan_checkins` (`id`, `loan_id`, `phase`, `user_id`, `meetup_point_id`, `checked_in_at`)
   - `loan_events` (`id`, `loan_id`, `actor_id`, `event_type`, `metadata`, `created_at`) — append-only lifecycle & accountability audit log
   - `loan_messages` (`id`, `loan_id`, `sender_id`, `body_masked`, `created_at`)
5. **Trust, Karma, Sanctions & Safety:**
   - `karma_ledger` (`id`, `user_id`, `delta`, `entry_type`, `hold_group_id`, `reason_code`, `ref_type`, `ref_id`, `created_at`) — append-only, server-written only
   - `sanctions` (`id`, `user_id`, `loan_id`, `sanction_type`, `reason`, `starts_at`, `ends_at`, `created_by`, `created_at`)
   - `user_badges` (`user_id`, `badge_code`, `awarded_at`, `meta`)
   - `notifications` (`id`, `user_id`, `type`, `title`, `body`, `ref_id`, `read_at`, `created_at`)
   - `blocks` (`blocker_id`, `blocked_id`, `created_at`)
   - `reports` (`id`, `reporter_id`, `target_type`, `target_id`, `reason`, `status`, `admin_note`, `resolved_by`, `created_at`)
   - `admin_audit_logs` (`id`, `admin_id`, `action`, `target_type`, `target_id`, `metadata`, `created_at`) — append-only

---

## 3. Loan State Machine (Server-Enforced)

```mermaid
stateDiagram-v2
    [*] --> requested
    requested --> accepted : Lender accepts
    requested --> rejected : Lender rejects
    requested --> cancelled : Borrower cancels
    accepted --> handed_over : QR pickup + photos
    accepted --> cancelled : Either cancels before pickup
    handed_over --> returned : QR return + photos
    handed_over --> overdue : Past due_at
    overdue --> returned : Late QR return + photos
    handed_over --> disputed : Report/issue raised
    overdue --> disputed : Report/issue raised
    disputed --> returned : Admin resolves
```

---

## 4. Security & RBAC Model

1. **Domain Enforcement (3 Layers):**
   - **Client:** `isAllowedCampusEmail()` + `zod` schema rejects non-`@poornima.edu.in` emails, `+alias` farming, query chars (`?`), whitespace, and `..`.
   - **Auth Hook / Trigger:** Postgres trigger on `auth.users` blocks creation of any account outside `is_allowed_campus_email()`.
   - **RLS:** `public.is_verified_campus_user()` (fixed `search_path = public`, `(select auth.uid())`) checks user exists in `profiles` with valid `@poornima.edu.in`, `deleted_at IS NULL`, and `is_suspended = false`. Policies use `(select auth.uid())` InitPlan optimization across all tables & storage buckets.
2. **Privacy Isolation & Photo Metadata Stripping (RBAC + Storage):**
   - `profiles` SELECT policy allows `(select auth.uid()) = id` OR `(select public.is_admin())`.
   - Other students read only safe public columns via security-invoker `public_profiles` backed by `get_safe_public_profiles()` (never `email`, `room_number`, or private flags).
   - Handover condition photos (`handover-photos`), avatars (`avatar-photos`), and item photos (`listing-photos`) live in private Supabase Storage buckets with participant/owner RLS policies; client uploads validate magic bytes (`src/lib/imageMetadata.ts`) and strip EXIF/GPS metadata on **every** file size before upload.
   - Self-service account deletion (`src/lib/account.ts` + `delete_my_account()` in `0014`) purges Storage photos, clears `avatar_path` & `photo_paths`, redacts historical `loan_messages` sent by the user, revokes sessions globally, and keeps anonymised loan records (`Deleted User`).
3. **Server-Authoritative Writes:**
   - `karma_ledger` and server-owned audit/governance tables (`policy_config`, `loan_events`, `sanctions`, `admin_audit_logs`) have zero client INSERT/UPDATE/DELETE policies and revoke write table privileges (`0019`–`0020`); only `SECURITY DEFINER` Postgres functions write to them.
    - All trigger and event-trigger functions plus internal policy helpers (`get_policy_int`, `get_policy_json`, `compute_required_stake_karma`) revoke `PUBLIC`/`anon`/`authenticated` `EXECUTE` (`0020`).
   - Loan transitions execute via `transition_loan_status()` RPC validating caller role, state machine edges, and no overlapping active loan on the same `listing_id` (backed by partial unique index `uq_active_loan_per_listing`).
   - QR tokens are signed server-side in Postgres `pgcrypto` HMAC using `private.app_secrets` (`qr_hmac_secret`, unreachable by PostgREST), single-use (`used_at IS NULL`), and expire in 2 minutes.
   - **Scheduled work and catch-up:** Supabase projects may not have `pg_cron` enabled. Reminder/catch-up RPCs run when users open relevant app screens; scheduled processing is used only where `pg_cron` is configured. App-open catch-up does not guarantee an immediate notification while a user is away.
4. **No Secrets in Frontend:** `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `QR_SIGNING_SECRET`, and admin bootstrap passwords never use `VITE_` prefixes and never enter the browser bundle.
