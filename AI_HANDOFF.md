# PU Padosi — Complete Project Master Guide & Universal AI Handoff (`AI_HANDOFF.md`)

> **READ THIS FILE FIRST** in any AI assistant (**Antigravity, Claude Code, OpenAI Codex, Cursor, Copilot, etc.**).
> If the user says **`"complete all pending work"`** (or continues the project), follow the **Startup Protocol**, **Strict Rules**, and **Exact Pending Queue** below step-by-step without guessing or asking already-answered questions.

---

## 0. Startup Protocol (What Any New AI Must Do Immediately)

1. Check current Git state before editing:
   ```bash
   git status --short
   git log -n 6 --oneline --decorate
   ```
   - **Active release branch:** `main` / `origin/main` (`https://pu-padosi.vercel.app/`, GitHub repo `https://github.com/suryavardhansinghsolanki/pu-padosi.git`) — holds **Core Phases 0–8 + Pre-Deploy & Advisor Hardening + Accountability Phases 1–7** (`0001`–`0020`, applied and verified on live Supabase).
2. Read the exact remaining work in **Section 4** below (`Step E / Phase 9` only) and work **strictly ONE phase at a time**.
3. Run the **Mandatory Phase Gate** at the end of each completed phase:
   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run build
   npm run security:audit
   ```
   Plus `npm run test:e2e` whenever flows/E2E change. Fix every failure cleanly before reporting.
4. Show a clear summary (what was built, new SQL migration summary before user runs it in Supabase SQL Editor, manual verification steps, what is pending), commit in small clean commits, push to GitHub (per user rule below), and wait for approval if an open decision or manual DB migration is needed before live deploy.

---

## 1. Non-Negotiable Project Rules (Identical Behavior Across Every AI Tool)

1. **Zero Lies / Zero Fake Claims:** Never mark something done unless implemented AND verified with actual test/command output. Never fabricate metrics or unverified claims.
2. **One Phase at a Time:** All Core Phases 0–8 and Accountability Phases 1–7 (`0001`–`0020`) are complete and merged to `main`; only **Phase 9 (Custom `.com` Launch)** remains.
3. **Never Edit Applied SQL Migrations (`0001`–`0020`):** Always create a new additive migration file (`0021_...`). Summarize every new SQL migration clearly so the user can review and run it in Supabase SQL Editor.
4. **Never Expose or Commit Secrets:** Never print or commit `.env.local`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `QR_SIGNING_SECRET`, or admin bootstrap passwords. Keep real secrets strictly in gitignored `.env.local` and Vercel/Supabase dashboards.
5. **Preserve 100% Existing Features & Branding:**
   - Brand: **PU Padosi** (`Poornima University` official logo `public/assets/pu-logo.jpg`, campus photo `public/assets/pu-campus.jpg`, crest SVG `public/pu-padosi-crest.svg`, Navy `#0D2B6B` & Gold `#F5B700` theme).
   - Keep `give_free`, `lend_free`, `lend_paid`, `sell` modes (`0008`), `estimated_value_inr` (`0009`), and `avatar-photos` (`0011`) intact.
   - Do **NOT** re-add the optional "Included Accessories Checklist" input removed by the user in commit `94d9f85` on `AddItemPage.tsx`.
6. **3-Layer `@poornima.edu.in` Domain Lock:** Enforce lowercase + trim + strict campus local-part regex (blocking `+alias` farming, `?` query tricks, `..`, whitespace, subdomains) in UI/Zod (`src/lib/env.ts`, `src/lib/validation.ts`), Auth trigger (`is_allowed_campus_email()`), and Postgres RLS (`is_verified_campus_user()`).
7. **Privacy, RBAC & Server Authority:**
   - Never expose student `email`, `room_number`, or private flags to other students (peers read only `public_profiles` security-invoker view).
   - Server Postgres RPCs/triggers own all loan state transitions, HMAC QR tokens (2-min, single-use), `karma_ledger` (append-only via `prevent_row_mutation()`), `sanctions`, and `admin_audit_logs`.
   - Uploaded images MUST validate magic bytes and strip EXIF/GPS metadata (`src/lib/imageMetadata.ts`) regardless of file size.
8. **Update Docs & Auto-Sync GitHub Repo (`https://github.com/suryavardhansinghsolanki/pu-padosi`):**
   - After working steps, update `docs/PROGRESS.md`, `docs/ARCHITECTURE.md`, `docs/TOOLS_USED.md`, and this `AI_HANDOFF.md`.
   - Commit cleanly and push tested updates to GitHub (`feature/accountability` during Phase 5–7; `main` once ready to ship to Vercel `https://pu-padosi.vercel.app/`).
   - **Windows TLS Note:** If `git push` fails with `schannel: SEC_E_UNTRUSTED_ROOT`, use `git -c http.sslBackend=openssl push ...` (keeps full TLS verification enabled; NEVER set `http.sslVerify=false`).
9. **100% Free Tier Only:** No paid APIs, no payment gateways, no native mobile app.
10. **Keep Code Simple & Explained:** Concise docstrings/comments on non-obvious logic so Team Nexora can explain every module cleanly.

---

## 2. Live Environment, Credentials & Approved Design Decisions (Do Not Re-Ask User)

- **GitHub Repo:** `https://github.com/suryavardhansinghsolanki/pu-padosi.git`
- **Live Vercel Staging URL:** `https://pu-padosi.vercel.app/` (auto-deploys from `origin/main` via GitHub)
- **Target Future Custom Domain:** `https://pupadosi.com` & `https://www.pupadosi.com` (not purchased/linked yet — switch when user instructs)
- **Campus Data Seeded (`supabase/seed/0001_campus_config.sql`):**
  - **7 Living Zones:** Boys Hostel H-1..H-4, Girls Hostel G-1..G-2, Day Scholar
  - **33 Programs across 9 Faculties**
  - **5 Public Meetup Points:** Main Gate Hub, Central Library, Academic Block Reception, Hostel Reception, Food Court/Canteen
- **Admin Accounts:** Provisioned from `.env.local` via `npm run seed:admins` (`2024btechcsbsurya19794@poornima.edu.in`, `2024btechcsbsakshi18026@poornima.edu.in`).
- **Auth Mode:** 6-digit Email OTP (student login) + Password tab (admin login).
- **Locked Accountability Defaults (`policy_config` in `0012`, full spec in `docs/ACCOUNTABILITY_DESIGN.md` Section 6):**
  - Dispute adjudication: PU Padosi student admins only; appeals strictly enforced by DB CHECK + RPC to require a **different admin** (`appeal_decided_by <> decided_by`).
  - Windows & Caps: `handover_confirm_window_hours = 24`, `dispute_window_after_return_hours = 48`, `dispute_response_window_hours = 48`, `dispute_admin_sla_hours = 48`, `closed_dispute_retention_days = 30`, `cancellation_notice_hours = 2`, `pickup_checkin_grace_minutes = 30`, `max_active_borrows = 2`, `new_user_loans_before_full_access = 2`, `max_extensions = 1` (max `+48h`), `nudge_cooldown_hours = 24`, `overdue_flag_to_admin_days = 7`, `same_pair_karma_cap_count = 2` per `same_pair_karma_cap_days = 30`.
  - Karma Rules: Starter `+50`; first 2 listings `+25` each (7-day unlent clawback); completed lend `+10`; on-time return `+5`; `karma_late_return = -5`; `karma_no_show = -5`; `karma_frivolous_dispute = -10`; `karma_dispute_lost = -15`.
  - **Approved Phase 5 Value Tiers & Stakes (`policy_config`):**
    - Low (`₹0–₹500` or unspecified): Stake `5` Karma (available immediately on starter `50` Karma)
    - Medium (`₹501–₹3,000`): Stake `15` Karma (requires `2+` completed returns)
    - High (`₹3,001–₹1,00,000`): Stake `30` Karma (requires `2+` completed returns & `>= 30` available Karma)
  - **Approved Phase 6 Money Safeguard (Decision C1/Q5 Option B):** Keep `lend_paid` and `sell` listing modes intact. Scope `"Padosi is free. Never pay anyone. Report if asked."` warnings + `"Asked for money / payment"` report category strictly to **free listings (`give_free` / `lend_free`) and Ask-First loans**, clarify in `TermsPage.tsx` & `PrivacyPage.tsx`, and append `• Not an official Poornima University service` to `theme.brand.footerLine` in `src/styles/theme.ts`.

---

## 3. Complete Inventory: What Is Already Built & Where Everything Lives

### A. Database Migrations (`supabase/migrations/`)

| Migration | Scope & Key Objects | Status in Repo |
| :--- | :--- | :--- |
| `0001_phase1_auth_onboarding.sql` | `zones`, `departments`, `meetup_points`, `profiles`, `karma_ledger`, `is_allowed_campus_email()`, `is_verified_campus_user()`, `is_admin()`, Auth domain lock triggers, `complete_onboarding()` (`+50` Karma) | Done (Applied on live Supabase) |
| `0002_phase2_listings_wishlist.sql` | `listings`, `wishlists`, `contains_prohibited_item_terms()`, `guard_listing_writes()`, `listing-photos` bucket | Done (Applied on live Supabase) |
| `0003_phase3_requests_offers.sql` | `borrow_requests`, `request_offers`, Realtime publication | Done (Applied on live Supabase) |
| `0004_phase4_loans_qr_reminders.sql` | `private.app_secrets`, `loans` (`uq_active_loan_per_listing`), `handover_tokens`, `handovers`, `notifications`, QR HMAC RPCs, `handover-photos` bucket | Done (Applied on live Supabase) |
| `0005_phase5_karma_badges_leaderboard.sql` | `user_badges`, listing `+25`/clawback triggers, return `+10`/`+5`/`-5`, `get_my_trust_summary()`, `get_campus_leaderboard()` | Done (Applied on live Supabase) |
| `0006_phase6_chat_reports_admin.sql` | `blocks`, `is_blocked_between()`, `loan_messages` + `mask_sensitive_contact_text()`, `reports`, admin moderation RPCs | Done (Applied on live Supabase) |
| `0007_phase7_privacy_account_deletion.sql` | Initial `delete_my_account()` DPDP anonymization RPC | Done (Applied on live Supabase) |
| `0008_phase8_listing_modes_custom_duration.sql` | `give_free` / `lend_free` / `lend_paid` / `sell`, `price_inr`, `is_lifetime`, `available_until`, `sync_expired_listings()` | Done (Applied on live Supabase) |
| `0009_phase8_estimated_item_value.sql` | `listings.estimated_value_inr` & `loans.estimated_value_inr` snapshot | Done (Applied on live Supabase) |
| `0010_phase8_security_audit_fixes.sql` | Security hardening, `admin_audit_logs`, `admin_list_profiles()`, `guard_borrow_request_writes()` | Done (Applied on live Supabase) |
| `0011_phase8_profile_avatars.sql` | `profiles.avatar_path`, `avatar-photos` private bucket (JPG/PNG), `update_my_avatar()` | Done (Applied on live Supabase) |
| `0012_accountability_phase1_foundation.sql` | `policy_config`, `loan_events`, `sanctions`, `prevent_row_mutation()`, `karma_ledger` `entry_type`/`hold_group_id`, `compute_user_karma_breakdown()`, `can_borrow()`, `active_sanctions()` | Done (Applied on live Supabase) |
| `0013_accountability_phase2_handover_reliability.sql` | `listings.accessories`, `loan_checkins`, `check_in_at_meetup()`, `report_handover_no_show()`, `lender_attest_pickup()`, `respond_attested_pickup()`, `process_pending_attested_handovers()`, `checklist_covers_snapshot()` | Done (Applied on live Supabase) |
| `0014_pre_deploy_security_perf_fixes.sql` | Hardened `is_allowed_campus_email()`, `SET search_path = public`, `security_invoker` `public_profiles` + `get_safe_public_profiles()`, 37 `(select auth.uid())` RLS policies, 7 performance indexes (`idx_karma_ledger_user_type_hold`), DPDP `delete_my_account()` photo/chat scrub (safe/conditional if `0012`/`0013` absent) | Done (Applied on live Supabase) |
| `0015_accountability_phase3_return_overdue.sql` | `loan_extensions`, `run_overdue_and_reminder_sweep()` (`due-24h`/`due`/`+1d`/`+3d`/`+7d` + `pg_cron`), auto `borrow_lock`, `send_loan_nudge()`, `request_loan_extension()`, `respond_loan_extension()`, `assert_borrow_eligible()` | Done (Applied on live Supabase) |
| `0016_accountability_phase4_disputes.sql` | `loan_disputes`, `listings.is_frozen_dispute`, `loans.is_item_permanently_lost`, `dispute-evidence` bucket, `open_loan_dispute()`, `respond_to_loan_dispute()`, `admin_decide_dispute()`, `appeal_dispute_decision()`, `admin_decide_appeal()` (different admin), `admin_get_dispute_chat()`, `admin_get_user_dispute_stats()`, `purge_expired_dispute_evidence()` | Done (Applied on live Supabase) |
| `0017_accountability_phase5_karma_stakes.sql` | `loans.stake_karma` / `stake_status`, `compute_required_stake_karma()`, `hold_loan_stake()`, `release_loan_stake()`, `forfeit_loan_stake()`, `reverse_forfeited_loan_stake_on_appeal()`, `release_eligible_loan_stakes()` (`returned_at + 48h` sweep) | Done (Applied on live Supabase) |
| `0018_accountability_phase6_trust_safeguards.sql` | `listings.min_borrower_tier`, `loans_distinct_parties`, `public_trust_stats` / `get_public_trust_stats()`, same-pair `2/30d` Karma cap, request/dispute/appeal rate limits, `confirm_handover_qr()` return fix | Done (Applied on live Supabase) |
| `0019_final_advisor_and_rls_hardening.sql` | Dynamic `search_path = public` lock across all `public` functions, `PUBLIC`/`anon` execute & view revoke preserving `authenticated` RLS/RPC access, `security_invoker = true` verification, Phase 4–6 indexes, server-table write locks | Done (Applied on live Supabase) |
| `0020_advisor_cleanup_and_policy_consolidations.sql` | Splits config `FOR ALL` admin policies to remove duplicate `SELECT` policies (`0006`), revokes `EXECUTE` on trigger/event_trigger functions (`0028`/`0029`) + internal policy helpers, write-locks server-owned tables | Done (Applied on live Supabase) |

> **Also in `supabase/`:** `supabase/seed/0001_campus_config.sql` (zones, departments, meetup points seed) and `supabase/tests/rls_isolation_test.sql` (SQL RLS test suite).

### B. Frontend Architecture (`src/`)

- **Routing & Shell:** [`src/App.tsx`](src/App.tsx) (`React.lazy` + `Suspense` across 19 secondary/auth routes; `SplashPage` eager -> `304.85 kB` / `90.84 kB` gzip main chunk), [`src/components/RouteGuards.tsx`](src/components/RouteGuards.tsx), [`src/components/AppShell.tsx`](src/components/AppShell.tsx), [`src/components/ErrorBoundary.tsx`](src/components/ErrorBoundary.tsx), [`src/components/PwaStatusBar.tsx`](src/components/PwaStatusBar.tsx), [`src/styles/theme.ts`](src/styles/theme.ts).
- **Auth Context:** [`src/contexts/AuthContext.tsx`](src/contexts/AuthContext.tsx), [`src/contexts/authContextStore.ts`](src/contexts/authContextStore.ts), [`src/contexts/useAuth.ts`](src/contexts/useAuth.ts) (`{ scope: 'global' }` logout + CacheStorage purge).
- **20 Pages (`src/pages/`):**
  - Public / Auth / Onboarding: `SplashPage.tsx` (`/`), `LoginPage.tsx` (`/login`), `OnboardingPage.tsx` (`/onboarding`), `PrivacyPage.tsx` (`/privacy`), `TermsPage.tsx` (`/terms`), `DevelopersPage.tsx` (`/developers`).
  - Core Marketplace & Requests: `HomePage.tsx` (`/home`), `ExplorePage.tsx` (`/explore`), `AddItemPage.tsx` (`/add`), `ItemDetailPage.tsx` (`/item/:id`), `RequestsPage.tsx` (`/requests`), `PostRequestPage.tsx` (`/requests/new`), `RequestDetailPage.tsx` (`/requests/:id`).
  - Loans, Handover, Chat, Trust & Admin: `MyRequestsPage.tsx` (`/loans`), `LoanDetailPage.tsx` (`/loans/:id`), `NotificationsPage.tsx` (`/notifications`), `ChatPage.tsx` (`/chat`, `/chat/:loanId`), `ProfilePage.tsx` (`/profile`), `LeaderboardPage.tsx` (`/leaderboard`), `AdminPage.tsx` (`/admin`).
- **Reusable Components (`src/components/`):** `ListingCard.tsx`, `RequestCard.tsx`, `QrHandoverPanel.tsx`, `BalanceNudgeBanner.tsx`, `ReportBlockModal.tsx`.
- **Client Domain Modules (`src/lib/`):** `env.ts`, `supabase.ts`, `validation.ts`, `otpRateLimit.ts`, `campusConfig.ts`, `prohibitedItems.ts`, `imageMetadata.ts` (EXIF/GPS strip + magic bytes), `imageCompression.ts`, `avatars.ts`, `listings.ts`, `requests.ts`, `loans.ts`, `karma.ts`, `chat.ts`, `safety.ts`, `notifications.ts`, `accountability.ts`, `disputes.ts`, `admin.ts`, `account.ts`.
- **TypeScript Types:** [`src/types/database.ts`](src/types/database.ts).

### C. Build, Security Config, Scripts & Existing Tests

- **Hosting / PWA / Test Config:** [`vercel.json`](vercel.json) (SPA rewrite + CSP, HSTS, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(self)`), [`vite.config.ts`](vite.config.ts) (Workbox `NetworkOnly` for `https://*.supabase.co/**`), [`playwright.config.ts`](playwright.config.ts) (`workers: 1`, `timeout: 90_000`), [`eslint.config.js`](eslint.config.js), [`.github/workflows/ci.yml`](.github/workflows/ci.yml).
- **Scripts (`scripts/`):**
  - `npm run security:audit` -> [`scripts/security-audit.mjs`](scripts/security-audit.mjs) (secret/XSS bundle scan)
  - `npm run verify:rls` -> [`scripts/verify-rls.mjs`](scripts/verify-rls.mjs) (live multi-user RLS + storage isolation verifier)
  - `npm run seed:admins` -> [`scripts/seed-admins.mjs`](scripts/seed-admins.mjs)
  - `npm run seed:demo` -> [`scripts/seed-demo.mjs`](scripts/seed-demo.mjs) (local/staging only — NEVER run against production)
- **Verified Baseline on `main` (`2026-12-15`):**
  - `npm run lint`: **0 errors, 0 warnings**
  - `npm run typecheck`: **0 errors**
  - `npm test`: **29 test files, 88 tests passed**, 0 stderr warnings
  - `npm run build`: **0 warnings** (`index` chunk `304.95 kB` / `90.88 kB` gzip; PWA precache `73` entries)
  - `npm run security:audit`: **PASSED** (`88` source files, `68` bundle files)
  - `npm run security:secrets`: **PASSED** (`--all`, `156` items checked; enforced via `.githooks/` pre-commit & pre-push)
  - `npm run verify:rls`: **PASSED** against live Supabase (`ALL LIVE RLS, STORAGE & ACCOUNTABILITY PHASE 1-6 ISOLATION CHECKS PASSED!`)
  - `npm audit --omit=dev`: **1 high** (`zod <4.6.6` `GHSA-mrhx-c7xc-m3w5`, requires breaking v4 upgrade — handle in post-launch PR)
  - Playwright E2E ([`e2e/borrow-cycle.spec.ts`](e2e/borrow-cycle.spec.ts)): **14/14 scenarios** (`chromium-desktop` 7/7 + `chromium-mobile` 7/7, mocked Supabase routes; note `vite` preview teardown can linger on Windows)

---

## 4. Exact Pending Work Queue (Only Phase 9 Remains)

### Step A — Live Supabase Catch-Up & Verification (COMPLETED)
- Applied `0001`–`0020` + `supabase/seed/0001_campus_config.sql` in Supabase SQL Editor (`0001` made re-run safe via guarded `public_profiles` creation).
- Verified `npm run verify:rls` passing end-to-end against live Supabase; Supabase Security Advisor at `0` errors / `0` anon `0028` warnings (only 42 intentional `authenticated` `SECURITY DEFINER` RPC/RLS helpers + 1 optional Dashboard `auth_leaked_password_protection` toggle).

### Step B — Accountability Phase 5 (COMPLETED)
- Implemented in `supabase/migrations/0017_accountability_phase5_karma_stakes.sql`, `src/lib/karma.ts`, `src/pages/ItemDetailPage.tsx`, `src/pages/LoanDetailPage.tsx`, and tests (`karma.test.ts`, `ItemDetailPage.test.tsx`, `rls_isolation_test.sql`, `e2e/borrow-cycle.spec.ts`).

### Step C — Accountability Phase 6 (COMPLETED)
- Implemented in `supabase/migrations/0018_accountability_phase6_trust_safeguards.sql`, `src/components/PublicReliabilityCard.tsx`, `src/lib/safety.ts`, `src/lib/accountability.ts`, `src/styles/theme.ts`, `ItemDetailPage.tsx`, `ProfilePage.tsx`, `AddItemPage.tsx`, `ChatPage.tsx`, `TermsPage.tsx`, `PrivacyPage.tsx`, and unit/component/SQL tests (`safety.test.ts`, `accountability.test.ts`, `PrivacyTerms.test.tsx`, `rls_isolation_test.sql`).

### Step D — Accountability Phase 7: Full Hardening, Regression & Merge to `main` (COMPLETED)
- Expanded `supabase/tests/rls_isolation_test.sql` (Sections 1–10) & `scripts/verify-rls.mjs` (Sections 1–10).
- Verified `npm run lint`, `npm run typecheck`, `npm test` (29/29 files, 88/88 tests), `npm run build`, `npm run security:audit`, and 14/14 Playwright desktop + mobile E2E scenarios.
- Synced `docs/ARCHITECTURE.md`, `docs/TOOLS_USED.md`, `docs/PROGRESS.md`, merged `feature/accountability` cleanly into `main`, and pushed `origin/main`.

### Step E — Phase 9: Custom `.com` Domain Move & Post-Launch Checklist (When User Switches from `pu-padosi.vercel.app`)
- Add `pupadosi.com` + `www.pupadosi.com` DNS (`A`/`CNAME`) in Vercel.
- Update `VITE_APP_URL` in Vercel env vars + trigger redeploy; update Supabase **Site URL** and **Redirect URLs**.
- Configure Resend custom domain (SPF/DKIM records, replacing `onboarding@resend.dev`) and increase Supabase Auth email rate limit above `2 emails/hr`.
- Perform real-phone HTTPS camera QR smoke test & Mobile Lighthouse audit on the custom domain.
- Post-launch PR: migrate `zod` `v3` -> `v4` (`GHSA-mrhx-c7xc-m3w5`), verify Supabase region (`ap-south-1`), and monitor 7-day free-tier pause & 1 GB Storage / email quotas.

---

## 5. Supporting Reference Docs Index
- [`NEW_LAPTOP_SETUP.md`](NEW_LAPTOP_SETUP.md) — New laptop setup, `.env.local` transfer checklist, commands & Phase 9 resume prompt
- [`docs/PROGRESS.md`](docs/PROGRESS.md) — Phase-by-phase build log
- [`docs/ACCOUNTABILITY_DESIGN.md`](docs/ACCOUNTABILITY_DESIGN.md) — Detailed specs & approved decisions for Accountability Phases 1–7
- [`docs/PRE_DEPLOY_AUDIT_HANDOFF.md`](docs/PRE_DEPLOY_AUDIT_HANDOFF.md) — Detailed audit report, Web Vitals & `0014` notes
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Mermaid diagrams, schema tables, security model
- [`docs/PROJECT_OVERVIEW.md`](docs/PROJECT_OVERVIEW.md) — Campus zones/departments/meetup seed details & RBAC rules
- [`docs/TOOLS_USED.md`](docs/TOOLS_USED.md) — Complete libraries & AI attribution (Hackathon Rules 17 & 21)
- [`docs/SETUP_ACCOUNTS_GUIDE.md`](docs/SETUP_ACCOUNTS_GUIDE.md) — Free-tier Supabase/Resend/GitHub/Vercel setup guide
- [`docs/CODE_REVIEW.md`](docs/CODE_REVIEW.md) — Historical Codex static audit findings
