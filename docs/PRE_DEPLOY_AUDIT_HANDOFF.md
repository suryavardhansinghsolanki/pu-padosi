# PU Padosi — Pre-Deploy Audit Tracker & Final Summary

**Date:** 2026-12-12  
**Live GitHub / Vercel Branch:** `main` (`https://github.com/suryavardhansinghsolanki/pu-padosi.git`)  
**Scope:** Pre-deployment Security Audit (Step 1), Functional Bug Hunt & 2-User E2E (Step 2), Performance/Bundle/PWA Optimization (Step 3), and Deploy Readiness (Step 4).

---

## 1. Completed Code, Config, Database Migration & Test Work

1. **Auth Domain Lock & Session Hardening ([env.ts](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/lib/env.ts), [AuthContext.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/contexts/AuthContext.tsx))**
   - Tightened `isAllowedCampusEmail()` regex to block `+alias` karma-farming (`student+1@poornima.edu.in`), `?` query tricks (`evil.com?@poornima.edu.in`), double dots (`..`), and control whitespace.
   - Added `deleted_at` check on profile load + `{ scope: 'global' }` sign-out + non-precache runtime CacheStorage purge on logout.
2. **EXIF/GPS & Magic-Byte Sanitization ([imageMetadata.ts](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/lib/imageMetadata.ts), [imageCompression.ts](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/lib/imageCompression.ts), [avatars.ts](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/lib/avatars.ts))**
   - Re-encodes/strips EXIF, GPS, XMP, and comment segments from **all** uploaded images — even small files `< 300 KB` / `<= 250 KB` — and checks magic bytes for JPG, PNG, and WebP.
3. **Functional Bugs, Concurrency & Image CLS ([RequestDetailPage.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/pages/RequestDetailPage.tsx), [ChatPage.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/pages/ChatPage.tsx), [QrHandoverPanel.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/components/QrHandoverPanel.tsx), [NotificationsPage.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/pages/NotificationsPage.tsx), [ListingCard.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/components/ListingCard.tsx), [listings.ts](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/lib/listings.ts))**
   - Fixed `RequestDetailPage` `useCallback` loop on `selectedMeetupId` (selecting a meetup point no longer tears down & re-subscribes Realtime).
   - Added synchronous double-submit / in-flight guards & timer unmount cleanup across `ChatPage`, `RequestDetailPage`, and `QrHandoverPanel`.
   - Fixed `!user` infinite loading skeleton on `ChatPage` & `NotificationsPage`.
   - Added explicit `width={640} height={400} decoding="async"` on `ListingCard` and changed `fetchListings()` to sign only cover photos (`photo_paths[0]`).
4. **Vercel Security & Caching Headers ([vercel.json](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/vercel.json))**
   - Configured SPA fallback rewrite + strict `Content-Security-Policy` (only `'self'` + Supabase HTTPS/WSS + Google Fonts + `blob:`/`data:` for QR/image workers), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy: camera=(self)`.
   - Configured `Cache-Control: immutable` on `/assets/` and `no-cache, no-store` on `sw.js`/`registerSW.js`/`workbox-*.js`.
5. **Bundle Code-Splitting & PWA Cache Safety ([App.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/App.tsx), [vite.config.ts](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/vite.config.ts), [App.test.tsx](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/App.test.tsx))**
   - Converted 19 secondary/authenticated pages in `src/App.tsx` to `React.lazy` + `Suspense`, dropping main JS entry chunk from **`587.75 kB` (`162.84 kB` gzip)** to **`304.80 kB` (`90.82 kB` gzip)** (`-48.1%` raw, `-44.2%` gzip) with **0 Vite chunk warnings**.
   - Configured Workbox `NetworkOnly` for `https://*.supabase.co/**` so auth/DB/private storage responses are never cached in the PWA offline store.
   - Removed async `act(...)` stderr warning in `src/App.test.tsx`.
6. **Database Migration Ready (`0014`) & DPDP Storage Cleanup ([0014_pre_deploy_security_perf_fixes.sql](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/supabase/migrations/0014_pre_deploy_security_perf_fixes.sql), [account.ts](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/src/lib/account.ts), [verify-rls.mjs](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/scripts/verify-rls.mjs))**
   - `0014` hardens `is_allowed_campus_email()`, fixes 6 `Function Search Path Mutable` functions, recreates `public_profiles` with `WITH (security_invoker = true)`, converts all 37 RLS policies to `(select auth.uid())` InitPlan, adds 7 composite/partial indexes, and scrubs `avatar_path` / `photo_paths` / `loan_messages` inside `delete_my_account()`.

---

## 2. Observed Verification Results

| Check | Result | Scope & Exact Notes |
| :--- | :--- | :--- |
| `npm run lint` | **PASSED** | `0` errors, `0` warnings across workspace |
| `npm run typecheck` | **PASSED** | `tsc --noEmit` exit `0` |
| `npm test` | **PASSED** | **26 test files, 66 tests passed** (jsdom unit/component tests, 0 stderr warnings) |
| `npm run build` | **PASSED** | `index` chunk **`304.80 kB`** (`90.82 kB` gzip), PWA precache `71 entries`, 0 warnings |
| `npm run security:audit` | **PASSED** | `83` source files, `66` bundle files scanned — `0` leaked secrets or XSS sinks |
| `npm run test:e2e` | **PASSED** | **8/8 Playwright tests** (`chromium-desktop` 4/4 + `chromium-mobile` 4/4, `workers: 1`, mocked Supabase routes) |
| Mobile Web Vitals (`dist/` preview, Pixel 7) | **Measured** | `/` warm: FCP `120 ms`, LCP `976 ms`, CLS `0`; `/login`: FCP `84 ms`, LCP `440 ms`, CLS `0`; `/privacy`: FCP `48 ms`, LCP `396 ms`, CLS `0` (note: first cold browser visit with uncached external Google Fonts hit `10.8s` FCP before browser cache/SW warmed) |
| `npm audit --omit=dev` | **1 High** | `zod <4.6.6` (`GHSA-mrhx-c7xc-m3w5` memory exhaustion on oversized collections; fix requires breaking `zod@4.x` upgrade) |
| `npm run verify:rls` (Live Supabase) | **FAILED on `evil.com?@poornima.edu.in`** | Proved live DB still runs old `0001` regex until **`0014_pre_deploy_security_perf_fixes.sql`** is manually run in Supabase SQL Editor |

---

## 3. Final Launch Checklist (For `https://pu-padosi.vercel.app/` & Future `.com` Domain Move)

1. **Right Now (Fresh/Live Supabase + Vercel Staging `https://pu-padosi.vercel.app/`):**
   - Run all migrations in exact numeric order (`0001` → `0019`, ending with [`0019_final_advisor_and_rls_hardening.sql`](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/supabase/migrations/0019_final_advisor_and_rls_hardening.sql)) + [`supabase/seed/0001_campus_config.sql`](file:///d:/ADHVIT/Hackathon/Theme%20Like%20Poornima/supabase/seed/0001_campus_config.sql) in Supabase SQL Editor.
   - In Supabase Dashboard -> **Authentication -> URL Configuration**: add `https://pu-padosi.vercel.app` as Site URL and `https://pu-padosi.vercel.app/**` in Redirect URLs so staging OTP/session links work cleanly.
   - Run `npm run verify:rls` and refresh Supabase **Security Advisor** & **Performance Advisor**.
2. **Future Checklist When Switching to Custom `.com` Domain (`pupadosi.com` or Other):**
   - Point DNS (`A` / `CNAME` records shown by Vercel) for root `.com` & `www.` to Vercel.
   - Update `VITE_APP_URL` in Vercel Environment Variables to `https://<your-domain>` and trigger redeploy.
   - Update Supabase **Authentication -> URL Configuration** (`Site URL` + `Redirect URLs`) to the new `.com` domain.
   - Verify sending domain (SPF/DKIM DNS records) in **Resend** (replacing `onboarding@resend.dev`) and increase Supabase Auth email rate limit above `2 emails/hr`.
   - Perform real-phone HTTPS camera QR handover smoke test and run Mobile Lighthouse on the final `.com` domain.
3. **Post-Launch Maintenance:**
   - Plan a clean `zod` v3 -> v4 upgrade PR (addresses the 1 high `npm audit --omit=dev` advisory `GHSA-mrhx-c7xc-m3w5`).
   - Monitor Supabase free-tier 7-day inactivity pause, 1 GB storage quota, and Resend 100 emails/day free limit.
