# PU Padosi — Build Progress & Handoff Tracker

**Last Updated:** 2026-12-13  
**Active Dev Branch:** `feature/accountability` (Core Phases 0–8 + Audit `0014` + Accountability Phases 1–4 COMPLETE)  
**Live Vercel Branch / URL:** `main` (`https://pu-padosi.vercel.app/`, through Accountability Phase 3 + `0014` via GitHub `https://github.com/suryavardhansinghsolanki/pu-padosi.git`)  
**Universal AI Master Handoff:** **[`AI_HANDOFF.md`](../AI_HANDOFF.md)** *(read this first!)*  
**Current Remaining Step:** **Accountability Phases 5 -> 6 -> 7 -> Merge to `main` -> Phase 9 `.com` Launch Checklist (plus apply `0013`–`0016` SQL in Supabase SQL Editor)**

---

## Phase Checklist

- [x] **Phase 0 – Setup**
  - [x] Confirmed all 7 Open Questions + branding/RBAC requirements
  - [x] Initialized Vite + React 19 + TypeScript + Tailwind CSS + `vite-plugin-pwa`
  - [x] Configured Vitest + Testing Library + ESLint + strict `tsc --noEmit`
  - [x] Created Poornima Navy & Gold theme (`src/styles/theme.ts`, `tailwind.config.ts`) + crest/PWA SVGs (`public/`)
  - [x] Created `.gitignore` & `.env.example` (no secrets committed)
  - [x] Created full project & handoff documentation (`README.md`, `CLAUDE.md`, `AGENTS.md`, `docs/*`)
  - [x] Verified `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`

- [x] **Phase 1 – Auth + Onboarding**
  - [x] Official Poornima University logo (`public/assets/pu-logo.jpg`) and campus photo (`public/assets/pu-campus.jpg`) integrated into Splash & Login
  - [x] Supabase SQL migration (`supabase/migrations/0001_phase1_auth_onboarding.sql`): `zones`, `departments`, `meetup_points`, `profiles`, `public_profiles`, `karma_ledger`, and `complete_onboarding` / `get_my_karma_balance` RPCs
  - [x] Campus config seed (`supabase/seed/0001_campus_config.sql`): 7 zones, 33 faculty/program options across 9 faculties, 5 meetup points
  - [x] 3-layer `@poornima.edu.in` domain lock (client Zod, `auth.users` Postgres trigger, RLS policies)
  - [x] Login UI (6-digit Email OTP + Admin Login tab + OTP rate limiting)
  - [x] Onboarding screen (< 30s, admission year suggestion, private `room_number`, 18+, Terms checkbox, starter +50 Karma banner & atomic DB award)
  - [x] RBAC routes (`GuestOnlyRoute`, `OnboardingRoute`, `VerifiedRoute`, `AdminRoute`) + Admin Portal Phase 1 directory view
  - [x] Admin seed script (`scripts/seed-admins.mjs`) reading credentials solely from `.env.local`
  - [x] Phase 1 tests + lint + typecheck + build + commit

- [x] **Phase 2 – Listings + Explore + Wishlist**
  - [x] Updated `LoginPage` email placeholders to `@poornima.edu.in` (no hardcoded ID prefix)
  - [x] Supabase SQL migration (`supabase/migrations/0002_phase2_listings_wishlist.sql`): `listings`, `wishlists`, prohibited-item DB trigger, RLS policies, and private `listing-photos` Storage bucket
  - [x] Client photo compression (`src/lib/imageCompression.ts`, target `<= ~300 KB`, max 3 photos)
  - [x] Prohibited-items validator & listing rule banner (`src/lib/prohibitedItems.ts`)
  - [x] Screens: `HomePage` (Available Near You), `ExplorePage` (search, category, My Zone, My Dept, Available, Wishlist filters), `AddItemPage`, `ItemDetailPage` (public owner info, wishlist, owner availability/delete), and My Listings on Profile preview
  - [x] Phase 2 unit & component tests + lint + typecheck + build + commit
- [x] **Phase 3 – Ask-First Requests + Offers**
  - [x] Supabase SQL migration (`supabase/migrations/0003_phase3_requests_offers.sql`): `borrow_requests`, `request_offers`, prohibited-item trigger, atomic `accept_request_offer` RPC, participant-scoped RLS, and `supabase_realtime` publication
  - [x] Validation & live request helpers (`src/lib/requests.ts`, `subscribeToRequestsRealtime`, preset time windows)
  - [x] Screens: `RequestsPage` (live campus feed + filters), `PostRequestPage` (Ask-First form + mode switcher with `/add`), `RequestDetailPage` (offer to lend, withdraw, accept offer, cancel request), and live **Requests Near My Zone** on `HomePage`
  - [x] Phase 3 tests + lint + typecheck + build + commit
- [x] **Phase 4 – Loans: State Machine, QR Handover, Condition Photos & Reminders**
  - [x] Supabase SQL migration (`supabase/migrations/0004_phase4_loans_qr_reminders.sql`): `private.app_secrets`, `loans` + `uq_active_loan_per_listing`, `handover_tokens`, `handovers`, `notifications`, `transition_loan_status`, `issue_handover_qr`, `confirm_handover_qr`, `sync_my_loan_reminders`, and participant-only `handover-photos` Storage bucket
  - [x] `accept_request_offer` upgraded to atomically create an `accepted` loan
  - [x] `QrHandoverPanel` (`qrcode` generator + 2-min countdown + `html5-qrcode` camera scanner + token paste fallback + condition photo compression)
  - [x] Screens: `MyRequestsPage` (`/loans` Borrowed/Lent tabs), `LoanDetailPage` (`/loans/:id`), `NotificationsPage` (`/notifications` + unread bell in `AppShell`), and live Request-to-Borrow form on `ItemDetailPage`
  - [x] Phase 4 tests + lint + typecheck + build + commit
- [x] **Phase 5 – Karma Ledger, Badges, Streaks, Balance Nudge & Leaderboard**
  - [x] Supabase SQL migration (`supabase/migrations/0005_phase5_karma_badges_leaderboard.sql`): `user_badges`, server-side listing bonus (`+25` x 2 cap) + 7-day unlent clawback (`-25`), completed lend (`+10`), on-time (`+5`) / late (`-5`) return triggers, `resolve_loan_dispute` (`-15` fault penalty), `compute_on_time_streak`, `get_my_trust_summary`, and `get_campus_leaderboard` (Top 10% 30-day Top Contributor)
  - [x] `BalanceNudgeBanner` (friendly banner when 3+ borrows and 0–1 listings)
  - [x] Screens: `ProfilePage` (`/profile` with Karma credits, Lend-Borrow Balance, On-Time Streak, Badges, Ledger history, My Listings) and `LeaderboardPage` (`/leaderboard` with All-Time & 30-Day rankings)
  - [x] Phase 5 tests + lint + typecheck + build + commit
- [x] **Phase 6 – Per-Loan Chat, Notifications, Report/Block & Admin Portal**
  - [x] Supabase SQL migration (`supabase/migrations/0006_phase6_chat_reports_admin.sql`): `blocks`, `is_blocked_between()` guards, `loan_messages` with server-side `mask_sensitive_contact_text()` trigger + Realtime, `reports` with hourly rate limit, and `admin_resolve_report` / `admin_set_listing_hidden` / `admin_set_user_suspended` RPCs
  - [x] Client contact masking (`src/lib/chat.ts`), safety & block helpers (`src/lib/safety.ts`), and admin snapshot/moderation helpers (`src/lib/admin.ts`)
  - [x] Screens & modals: `ChatPage` (`/chat` & `/chat/:loanId`, active after acceptance, read-only after close), `ReportBlockModal` (wired into `ItemDetailPage` & `LoanDetailPage`), and full 4-tab `AdminPage` (Users + Suspend, Reports & Disputes `-15` ruling, Listings Hide/Unhide, Campus Config editor)
  - [x] Phase 6 tests + lint + typecheck + build + commit
- [x] **Phase 7 – PWA Polish, Privacy/Terms, Account Deletion & Empty/Error States**
  - [x] Supabase SQL migration (`supabase/migrations/0007_phase7_privacy_account_deletion.sql`): `delete_my_account()` RPC blocking active loans, wiping personal data (`email`, `display_name`, `room_number`, `zone_id`, `department_id`, `auth.users` metadata & sessions) while retaining anonymised loan records (`Deleted User`)
  - [x] Plain-language DPDP-aware `PrivacyPage` (`/privacy`) and `TermsPage` (`/terms`) linked across footers, onboarding, and profile
  - [x] `PwaStatusBar` (offline indicator + install prompt), `ErrorBoundary`, skip-to-content accessibility link, and typed `DELETE` account deletion workflow on `ProfilePage`
  - [x] Split `useAuth` out of `AuthContext.tsx` for zero ESLint warnings
  - [x] Phase 7 tests + lint + typecheck + build + commit
- [x] **Phase 8 – Security Checklist, Playwright E2E (2 Users) & Labelled Demo Seed**
  - [x] Static secret & XSS audit (`scripts/security-audit.mjs` — 0 secrets/XSS sinks across `src/` & `dist/`)
  - [x] Live RLS & Storage isolation test scripts (`scripts/verify-rls.mjs` + `supabase/tests/rls_isolation_test.sql`)
  - [x] Vite chunk splitting (`manualChunks` for `react`, `supabase`, `qr`)
  - [x] Playwright 2-user E2E suite (`e2e/borrow-cycle.spec.ts` — 4/4 tests passing across desktop Chrome & mobile Pixel 7)
  - [x] Labelled `[DEMO]` campus seed script (`scripts/seed-demo.mjs`, `npm run seed:demo`)
  - [x] Enforced live-camera-only Full HD (`1920x1080`) photo capture on `AddItemPage` (`Add Photo` click opens camera directly with Flash/Torch toggle, Flip Rear/Front toggle, continuous AF/AE/AWB + adaptive low-light boost, File/Folder uploaders disabled, `FULL_HD_MAX_DIMENSION = 1920` with EXIF/GPS scrub & `<300 KB` budget)
  - [x] Phase 8 audit, unit tests, E2E, build & commit

### Accountability Layer (`feature/accountability`)

- [x] **Accountability Phase A – Analysis & Architecture Design (`docs/ACCOUNTABILITY_DESIGN.md`)**
  - [x] Audited existing migrations `0001`–`0011`, state machine, Karma ledger, reminders, and RLS
  - [x] Mapped minimum non-breaking state machine delta (`returned -> disputed` only) and locked Q1–Q6 decisions
- [x] **Accountability Phase 1 – Foundation (`0012_accountability_phase1_foundation.sql`)**
  - [x] Added `policy_config` (26 seeded server defaults, zero hardcoding) + audited `admin_update_policy_config()` RPC
  - [x] Added append-only `loan_events` timeline + internal `log_event()` + automatic lifecycle trigger on `loans`
  - [x] Hardened append-only `admin_audit_logs` + shared `prevent_row_mutation()` trigger
  - [x] Added `sanctions` table + caller/admin-scoped `active_sanctions()` and `can_borrow()` helpers
  - [x] Extended `karma_ledger` with `entry_type` (`award_penalty`, `hold`, `release`, `forfeit`) + `hold_group_id` + immutability trigger
  - [x] Updated `ProfilePage` (Available vs Held Karma + `"Why Did My Karma Change?"` ledger details) & `AdminPage` (`Policy Config` editor + Audit Log viewer)
  - [x] Added Phase 1 Vitest + SQL + live RLS isolation tests
- [x] **Accountability Phase 2 – Handover Reliability (`0013_accountability_phase2_handover_reliability.sql`)**
  - [x] Added optional `listings.accessories` checklist builder (`AddItemPage`, `ItemDetailPage`) snapshotted into `loans.accessories_snapshot` and verified with photo angles at both pickup & return (`QrHandoverPanel`)
  - [x] Added `"I'm here"` meetup check-ins (`loan_checkins` + `check_in_at_meetup` RPC) + configurable grace-window no-show reporting (`report_handover_no_show`, `-5` Karma + sanction) + penalty-free notice-window cancellations
  - [x] Added `lender_attested` pickup fallback (`lender_attest_pickup` -> `24h` borrower confirm/dispute via `respond_attested_pickup` -> idempotent `process_pending_attested_handovers()` via `pg_cron` / app-open catch-up), flagged visibly on `LoanDetailPage` and `AdminPage`
  - [x] Hardened `issue_handover_qr`, `confirm_handover_qr`, and `lender_attest_pickup` with row locks blocking cancelled or concurrently active listings
  - [x] Added Phase 2 Vitest, React Testing Library, SQL/RLS isolation checks, and 2-user Playwright E2E coverage
- [x] **Accountability Phase 3 – Return & Overdue Enforcement (`0015_accountability_phase3_return_overdue.sql`)**
  - [x] Added idempotent `run_overdue_and_reminder_sweep()` engine (`due-24h`, `due`, `+1d`, `+3d` escalating reminders + `pg_cron` 15-min schedule + `sync_my_loan_reminders()` catch-up)
  - [x] Added automatic system `borrow_lock` sanction on overdue flip (`uq_active_system_borrow_lock_per_loan`), auto-lifted upon confirmed return, plus policy-driven late-return Karma penalty (`karma_late_return`)
  - [x] Added one-tap lender Nudge (`send_loan_nudge`, configurable cooldown) and borrower extension (`loan_extensions`, `request_loan_extension`, `respond_loan_extension` lifting overdue lock on approval)
  - [x] Added 7-day overdue auto-flagging (`admin_flagged_overdue_at` + `'admin_overdue_7d'` admin alerts) and `AdminPage` Long-Overdue queue
  - [x] Enforced concurrency-safe `assert_borrow_eligible()` (`FOR UPDATE` row lock) for overdue lock, `max_active_borrows`, and new-user low-value tier limit (`ItemDetailPage` + `PostRequestPage` banners)
  - [x] Added Phase 3 unit, React Testing Library, SQL schema/RLS checks, and 2-user Playwright E2E coverage
- [x] **Accountability Phase 4 – Disputes, Evidence, Appeals & Retention (`0016_accountability_phase4_disputes.sql`)**
  - [x] Added `loan_disputes` table, `listings.is_frozen_dispute`, `loans.is_item_permanently_lost`, private `dispute-evidence` storage bucket (`<=512 KB`, participant/admin RLS, purge-aware), and `sanctions_dispute_id_fkey`
  - [x] Added `open_loan_dispute()` (active/overdue or within configurable `48h` post-return window, freezing listing), `respond_to_loan_dispute()` (`48h` defense window), and identical Shared Evidence Summary view on `LoanDetailPage`
  - [x] Added `admin_decide_dispute()` (SLA deadline, fixed outcomes, written reason required, frivolous `-10` penalty, item-lost toggle, per-user dispute stats via `admin_get_user_dispute_stats()`)
  - [x] Added single `appeal_dispute_decision()` + `admin_decide_appeal()` enforcing DB CHECK & server rejection (`appeal_decided_by <> decided_by`) with append-only Karma reconciliation
  - [x] Restricted `loan_messages` RLS away from blanket admin reads, adding audited `admin_get_dispute_chat()` (`view_dispute_chat`), `closed_dispute_retention_days` purge, and anonymizing `delete_my_account()` dispute scrubbing while retaining outcomes
- [x] **Accountability Phase 5 – Karma Stake Hold / Release / Forfeit (`0017_accountability_phase5_karma_stakes.sql`)**
  - [x] Added `loans.stake_karma`, `loans.stake_status`, `loans.stake_settled_at`, `idx_loans_stake_held_returned`, and `compute_required_stake_karma()` reading `policy_config` (`Low 5`, `Medium 15`, `High 30`)
  - [x] Enforced `available_karma >= stake` in `assert_borrow_eligible()`, `request_listing_loan()`, `accept_request_offer()`, `confirm_handover_qr()`, and `lender_attest_pickup()`, holding stake via race-safe `hold_loan_stake()`
  - [x] Added `release_eligible_loan_stakes()` inside `run_overdue_and_reminder_sweep()` (`returned_at + 48h` clean auto-release), `forfeit_loan_stake()` (admin-confirmed borrower damage/loss only), and `reverse_forfeited_loan_stake_on_appeal()`
  - [x] Updated `ItemDetailPage` (pre-request stake tier & available Karma guard), `LoanDetailPage` (live stake status), `src/lib/karma.ts`, `karma.test.ts`, `ItemDetailPage.test.tsx`, `rls_isolation_test.sql`, and `borrow-cycle.spec.ts`
- [x] **Accountability Phase 6 – Trust Visibility, Sanction Ladder, Anti-Abuse & Money Safeguard (`0018_accountability_phase6_trust_safeguards.sql`)**
  - [x] Added `listings.min_borrower_tier` (`New` / `Regular` / `Trusted`), `loans_distinct_parties` constraint, safe `public_trust_stats` view & `get_public_trust_stats()` RPC, and `<PublicReliabilityCard />` on `ItemDetailPage` & `ProfilePage`
  - [x] Added Active Account Sanctions banner with appeal links on `ProfilePage`
  - [x] Enforced same-pair positive Karma cap (`2 loans / 30 days`) in `handle_loan_returned_karma()`, fixed `confirm_handover_qr()` return path, and added server rate limits on `request_listing_loan()`, `open_loan_dispute()`, and `appeal_dispute_decision()`
  - [x] Added Money Safeguard (`"Asked for money / payment"` report reason, `detectPaymentPattern()`, free-only `"Padosi is free. Never pay anyone. Report if asked."` banners), updated `TermsPage` & `PrivacyPage`, and appended `• Not an official Poornima University service` to `theme.brand.footerLine`
- [x] **Accountability Phase 7 – Full Security, Time-Based, Concurrency, Abuse & Playwright E2E Hardening**
  - [x] Expanded `scripts/verify-rls.mjs` (Section 10) & `supabase/tests/rls_isolation_test.sql` (Sections 1–11) covering `sanctions`, `loan_disputes`, `loan_extensions`, `admin_audit_logs`, `get_public_trust_stats()`, `anon` privilege revocations, and `0019` search_path checks
  - [x] Added final additive hardening migrations [`0019_final_advisor_and_rls_hardening.sql`](../supabase/migrations/0019_final_advisor_and_rls_hardening.sql) & [`0020_advisor_cleanup_and_policy_consolidations.sql`](../supabase/migrations/0020_advisor_cleanup_and_policy_consolidations.sql) (`search_path = public` lock, trigger/`anon` `EXECUTE` revoke, server-table write locks, and `zones`/`departments`/`meetup_points` policy consolidation)
  - [x] Synced `docs/ARCHITECTURE.md` & `docs/TOOLS_USED.md` across `0001`–`0020`
  - [x] Verified `eslint .`, `tsc --noEmit`, `vitest run` (29/29 files, 88/88 tests), `vite build` (73 precache entries), `security:audit` (88 source / 68 bundle files), `security:secrets` (154+ files), and Playwright desktop + mobile E2E runs
  - [x] Merged `feature/accountability` into `main` cleanly (`Step D` complete; `Step E / Phase 9` custom `.com` domain launch pending user domain purchase)
- [ ] **Phase 9 – Vercel Deploy, `pupadosi.com` DNS, Resend SPF/DKIM & Mobile Smoke Test**

### Pre-Deploy Security, Bug & Performance Audit (`audit/pre-deploy`)

See [PRE_DEPLOY_AUDIT_HANDOFF.md](./PRE_DEPLOY_AUDIT_HANDOFF.md) for the full issue-by-issue log, migration `0014` summary, and remaining audit checklist.

- [x] **Branch & Baseline Preservation**
  - [x] Created clean branch `audit/pre-deploy` preserving `feature/accountability` work (`8e25ed9`) without touching `main`
  - [x] Scanned git history for accidental secrets (only test mock JWT prefixes in `playwright.config.ts` and `src/lib/env.test.ts`; zero leaked live keys)
- [x] **Batch 1 Security, Bug & DB Fixes (Committed & Tested)**
  - [x] Hardened `@poornima.edu.in` validation (blocked `+alias`, `?`, whitespace, `..`), checked `deleted_at`, and switched logout to `{ scope: 'global' }` (`d69335f`)
  - [x] Added shared EXIF/GPS & magic-byte image metadata stripping (`src/lib/imageMetadata.ts`) across **all** photo sizes including `< 300 KB` uploads (`4bb7eed`)
  - [x] Fixed `RequestDetailPage` Realtime re-subscribe loop, synchronous double-submit guards in `ChatPage`/`RequestDetailPage`/`QrHandoverPanel`, `!user` loading locks, and `ListingCard` explicit `width`/`height` + cover-only signed URL optimization in `fetchListings` (`8fd2bf2`)
  - [x] Created migration `supabase/migrations/0014_pre_deploy_security_perf_fixes.sql` (`security_invoker` `public_profiles` view, `SET search_path = public`, `(select auth.uid())` InitPlan RLS policies, composite/partial indexes, full `delete_my_account()` photo/chat scrub) + updated `src/lib/account.ts` + extended `scripts/verify-rls.mjs` (`e9c6a8b`)
  - [x] Verified after final code edit: `npm run lint`, `npm run typecheck`, `npm test` (26 files / 66 tests passed), `npm run build`, and `npm run security:audit` (83 src / 8 bundle files passed)
  - [x] **Batch 2 Security, Performance & Verification Fixes (Committed & Pushed to `main`)**
  - [x] Upgraded `vercel.json` with strict CSP, HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy: camera=(self)`, immutable `/assets/` cache, and `no-cache` for Service Worker files
  - [x] Implemented route-level `React.lazy` + `Suspense` code splitting in `src/App.tsx` (reducing main bundle chunk from `587.75 kB` / `162.84 kB` gzip to `304.80 kB` / `90.82 kB` gzip with zero Vite chunk warnings)
  - [x] Configured `vite.config.ts` Workbox `runtimeCaching` with `NetworkOnly` for `https://*.supabase.co/**` and non-precache cache purge on logout in `src/contexts/AuthContext.tsx`
  - [x] Eliminated non-failing `act(...)` stderr warning in `src/App.test.tsx`; stabilized `playwright.config.ts` (`workers: 1`, `timeout: 90_000`) — all **8/8** Playwright 2-user E2E tests (Desktop Chrome + Mobile Pixel 7) pass
  - [x] Ran `npm audit --omit=dev` (1 high advisory on `zod <4.6.6`, major breaking v4 upgrade documented) and mobile Web Vitals probe on built `dist/` (`/` LCP `976 ms`, CLS `0`; `/login` LCP `440 ms`, CLS `0`)
- [ ] **Final Checklist Before Custom `.com` Launch (`pupadosi.com` / Future Domain)**
  - [x] Deployed initial live app on Vercel via GitHub (`https://pu-padosi.vercel.app/`) — keep Supabase `Site URL` & `Redirect URLs` pointing to `https://pu-padosi.vercel.app/**` during staging
  - [ ] Apply `0013`, fixed `0014_pre_deploy_security_perf_fixes.sql`, `0015`, and `0016` (once merged/deployed from `feature/accountability`) in Supabase SQL Editor, then re-run `npm run verify:rls` & check Supabase Security/Performance Advisors
  - [ ] Connect custom `.com` domain (`pupadosi.com` + `www.pupadosi.com`) DNS records in Vercel when ready
  - [ ] Update `VITE_APP_URL`, Supabase `Site URL` / `Redirect URLs` from `pu-padosi.vercel.app` to the new `.com` domain
  - [ ] Verify custom domain SPF/DKIM in Resend (replace `onboarding@resend.dev`) + raise Supabase Auth email rate limit (`> 2 emails/hr`)
  - [ ] Complete real-phone HTTPS camera QR smoke test & Mobile Lighthouse check on the final custom `.com` URL
  - [ ] Post-launch: Upgrade `zod` v3 -> v4 (`npm audit --omit=dev` advisory) and monitor Supabase 7-day pause / 1 GB storage limits

---

## Handoff Context (For Antigravity / Claude / Codex / Cursor)
Read **[`AI_HANDOFF.md`](../AI_HANDOFF.md)** FIRST for the full project inventory, locked rules/defaults, exact file locations, and the remaining launch queue (**Phase 9** custom `.com` domain & Resend DNS).
1. Confirm you are on branch `feature/accountability` (`git status` & `git log -n 6 --oneline`) — `main` stays deploy-safe while Accountability Phases 5–7 are completed.
2. Apply migrations `0013`, `0014`, `0015`, `0016` in order in Supabase SQL Editor before live RLS verification (`npm run verify:rls`).
3. Gate every phase with `npm run lint && npm run typecheck && npm test && npm run build && npm run security:audit`.
