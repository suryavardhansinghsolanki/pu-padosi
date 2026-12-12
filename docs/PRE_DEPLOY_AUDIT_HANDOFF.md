# PU Padosi — Pre-Deploy Audit Chat Tracker & Handoff (`audit/pre-deploy`)

**Date:** 2026-12-12  
**Branch:** `audit/pre-deploy` (branched from `feature/accountability` `2a3c84a`; `main` untouched at `15de8b8`)  
**Scope:** Pre-deployment Security Audit (Step 1), Bug Hunt (Step 2), Performance Optimization (Step 3), and Deploy Readiness (Step 4) without changing original UX/features/Karma rules.

---

## 1. Summary: What Was Completed in This Chat

All work below is committed cleanly on branch `audit/pre-deploy` in small, single-concern commits:

| Commit | Focus | What Was Fixed & Verified |
| :--- | :--- | :--- |
| `8e25ed9` | Baseline preservation | Preserved existing uncommitted work safely onto `audit/pre-deploy`, reverted stray edit on applied `0004`, removed `debug.log` (added to `.gitignore`), scanned git history for live secrets (none found). |
| `d69335f` | Auth hardening & logout | Tightened `isAllowedCampusEmail()` (`src/lib/env.ts`) to block `+alias` farming, `?` query tricks (`evil.com?@poornima.edu.in`), `..`, and whitespace; added `deleted_at` check + `{ scope: 'global' }` signOut in `src/contexts/AuthContext.tsx`; added regression tests in `src/lib/env.test.ts`. |
| `4bb7eed` | Image EXIF/GPS & MIME security | Created `src/lib/imageMetadata.ts` and updated `compressListingPhoto` (`src/lib/imageCompression.ts`) and `compressAvatarImage` (`src/lib/avatars.ts`) so **every** uploaded image — even `< 297 KB` / `<= 250 KB` — has EXIF/GPS metadata stripped and magic bytes checked before upload. Added regression tests in `src/lib/imageCompression.test.ts` and `src/lib/avatars.test.ts`. |
| `8fd2bf2` | Lifecycle bugs, races & CLS | Fixed `RequestDetailPage.tsx` `useCallback` loop on `selectedMeetupId` that tore down/re-subscribed Realtime when selecting a meetup point; added synchronous double-submit guards (`ChatPage.tsx`, `RequestDetailPage.tsx`, `QrHandoverPanel.tsx`); fixed `!user` stuck loading states (`ChatPage.tsx`, `NotificationsPage.tsx`); added timer/unmount cleanup in `QrHandoverPanel.tsx`; added explicit `width={640} height={400}` + `decoding="async"` on `ListingCard.tsx`; changed `fetchListings()` (`src/lib/listings.ts`) to request signed URLs only for cover photos (`photo_paths[0]`). |
| `e9c6a8b` | DB Security/Perf & DPDP cleanup | Created `supabase/migrations/0014_pre_deploy_security_perf_fixes.sql` (not yet applied to live Supabase — review first); updated `src/lib/account.ts` (`deleteMyAccount`) to delete user avatar & listing photos from Storage before revoking session + added unit test `src/lib/account.test.ts`; extended `scripts/verify-rls.mjs` with `anon` table checks, email bypass variants, cross-user loan/chat/notification/wishlist isolation, and invalid state transition checks. |

---

## 2. Verification Baseline (Run After Final Code Commit `e9c6a8b`)

- `npm run lint` — **PASSED** (0 errors, 0 warnings)
- `npm run typecheck` — **PASSED** (`tsc --noEmit` exit 0)
- `npm test` — **PASSED** (**26 test files passed, 66 tests passed**; non-failing stderr React `act(...)` warning in `src/App.test.tsx`)
- `npm run build` — **PASSED** (`dist/index.html` 1.37 kB, CSS 33.28 kB, `react` 52.58 kB, `supabase` 232.04 kB, `qr` 360.90 kB, `index` 587.75 kB — still emits Vite `> 500 kB` chunk warning; PWA precache 13 entries / 1238.34 KiB)
- `npm run security:audit` — **PASSED** (83 source files, 8 bundle files scanned; 0 secrets / XSS sinks)

---

## 3. Summary of Pending Migration `0014_pre_deploy_security_perf_fixes.sql`

> **Action Required Before Applying:** Review in repo, then run `supabase/migrations/0014_pre_deploy_security_perf_fixes.sql` in **Supabase SQL Editor** (do NOT edit applied migrations `0001`–`0013`).

1. **Email & Function Hardening:**
   - Hardens `public.is_allowed_campus_email()` regex (`^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?@poornima\.edu\.in$`, no `..`) and adds `SET search_path = public`.
   - Sets `SET search_path = public` on 6 existing functions (`contains_prohibited_item_terms`, `mask_sensitive_contact_text`, `is_valid_handover_photo_path`, `prevent_row_mutation`, `guard_sanctions_writes`, `checklist_covers_snapshot`).
   - Optimizes `is_verified_campus_user()` and `is_admin()` with `(select auth.uid())`.
2. **Fixes Supabase Security Advisor Error (`Security Definer View`):**
   - Adds `public.get_safe_public_profiles()` (`SECURITY DEFINER`, `SET search_path = public`, requires `is_verified_campus_user()`) and recreates `public.public_profiles` with `WITH (security_invoker = true)`, revoking all `anon` access.
3. **Fixes Supabase Performance Advisor Warnings (`Auth RLS Initialization Plan`):**
   - Rewrites all 37 RLS policies across `profiles`, `karma_ledger`, `listings`, `wishlists`, `borrow_requests`, `request_offers`, `loans`, `handovers`, `notifications`, `blocks`, `loan_messages`, `reports`, `loan_events`, `sanctions`, `loan_checkins`, and `storage.objects` (`listing-photos`, `handover-photos`, `avatar-photos`) to wrap `(select auth.uid())`.
4. **Performance Indexes:**
   - Adds `idx_listings_active_feed`, `idx_borrow_requests_open_created`, `idx_notifications_user_unread`, `idx_loans_lender_status`, `idx_loans_borrower_status`, `idx_karma_ledger_user_type_exp`, and `idx_reports_reporter_created`.
5. **DPDP Account Deletion Update (`delete_my_account()`):**
   - Also clears `profiles.avatar_path`, clears `listings.photo_paths`, and redacts messages sent by the deleted user in `loan_messages` (`'[Message removed after account deletion]'`).

---

## 4. What Is Pending Next (Exact Resume Checklist)

Continue on branch `audit/pre-deploy`:

1. **Apply Migration `0014` in Supabase + Re-check Advisors (User / Admin step):**
   - Run `supabase/migrations/0014_pre_deploy_security_perf_fixes.sql` in Supabase SQL Editor.
   - Open Supabase **Security Advisor** (confirm 0 Errors, check reduced Warnings) and **Performance Advisor** (confirm `Auth RLS Initialization Plan` warnings cleared).
   - Also note: Custom SMTP (`smtp.resend.com`) requires a verified sender domain (`pupadosi.com` SPF/DKIM) and appropriate Supabase Auth rate limits before launch.
2. **Create `vercel.json` Security Headers & SPA Routing (Step 1 & 4):**
   - Add SPA rewrite (`/(.*) -> /index.html`).
   - Add response headers: `Content-Security-Policy` (restrict to `'self'`, Supabase HTTPS/WSS project origin, Google Fonts, data/blob for QR/canvas previews), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self)`.
3. **Bundle Code-Splitting & PWA Cache Safety (Step 3):**
   - Convert heavy/secondary routes in `src/App.tsx` (`AdminPage`, `ChatPage`, `LoanDetailPage`, `LeaderboardPage`, `ProfilePage`, `ItemDetailPage`, `RequestDetailPage`, `AddItemPage`, `PostRequestPage`, `MyRequestsPage`, `NotificationsPage`, `PrivacyPage`, `TermsPage`, `DevelopersPage`) to `React.lazy` + `Suspense` fallback so main JS chunk drops well under `500 kB`.
   - Configure `vite.config.ts` Workbox `runtimeCaching` so `https://*.supabase.co/**` REST/Auth/Storage requests use `NetworkOnly` (never cached offline across sessions), and clear dynamic caches on logout.
   - Clean up the non-failing `act(...)` stderr warning in `src/App.test.tsx`.
4. **Live Verification & Dependency Audit (Steps 1, 2, 3):**
   - Run `npm audit --omit=dev` (requires network / outside sandbox) and fix safe updates.
   - Run `npm run verify:rls` against live Supabase (after applying `0014`).
   - Run `npm run test:e2e` (2-user Playwright borrow cycle; verify desktop + mobile).
   - Measure **before/after** bundle sizes and run Mobile **Lighthouse** on Home / Explore / Item Detail (target: Perf >= 90, LCP < 2.5s, CLS < 0.1).
   - Check Supabase project region & free-tier mitigations (7-day inactivity pause, 1 GB storage, Resend email quota).
5. **Final Hinglish Audit Report + Merge / Phase 9 Deploy:**
   - Generate the 6-section Hinglish Audit Report (Severity counts, per-bug table with root cause + verification + PII exposure, before/after perf table, OK checklist, known risks, honest Go/No-Go).
   - After user review & merge of `audit/pre-deploy`, proceed to **Phase 9** (Vercel deploy, `pupadosi.com` + `www.pupadosi.com` DNS, Resend SPF/DKIM, Supabase Redirect URLs, real-phone HTTPS camera QR smoke test).
