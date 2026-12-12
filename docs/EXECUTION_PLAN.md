# PU Padosi — Phased Execution Plan

We build **strictly one phase at a time**, verifying **lint + typecheck + unit tests + build** at the end of every phase before moving on.

| Phase | Scope | Key Deliverables | Gate Verification |
| :--- | :--- | :--- | :--- |
| **Phase 0** | **Setup** | Repo scaffold, Vite + React + TS + Tailwind + PWA, Navy/Gold theme (`src/styles/theme.ts`), `.env.example`, account setup guide, architecture/progress/handoff `.md` files | `lint`, `typecheck`, `test`, `build` |
| **Phase 1** | **Auth + Onboarding** | Supabase SQL (`0001_auth_profiles_config.sql`), 3-layer `@poornima.edu.in` domain lock, 6-digit Email OTP login + Admin login/RBAC, Onboarding screen (`zones`, `departments`, private `room_number`, 18+, starter +50 Karma), Auth Context, Protected Routes | Unit + RLS/domain tests, `lint`, `typecheck`, `build` |
| **Phase 2** | **Listings + Explore + Wishlist** | `listings` + `wishlists` tables & RLS, compressed photo upload (`<= 300 KB`), prohibited-item guardrails, Home + Explore + Item Detail + Add Item screens | Unit + component tests, `lint`, `typecheck`, `build` |
| **Phase 3** | **Ask-First Requests + Offers** | `borrow_requests` + `request_offers` tables, Supabase Realtime live feed, Post Request screen, Offer-to-Lend flow | Unit + Realtime tests, `lint`, `typecheck`, `build` |
| **Phase 4** | **Loans, QR Handover & Reminders** | `loans`, `handover_tokens`, `handovers` tables, Postgres state-machine RPC, 2-min signed single-use QR (`qrcode` + `html5-qrcode`), pickup/return condition photos, 24h/due/overdue reminders | State-machine + QR tests, `lint`, `typecheck`, `build` |
| **Phase 5** | **Karma, Badges, Streaks & Leaderboard** | Append-only `karma_ledger` triggers/functions, `+25` first 2 listings + 7-day clawback, `+10`/`+5`/`-5`/`-15` rules, Lend-Borrow Balance nudge, Badges, Leaderboard screen | Karma math & clawback tests, `lint`, `typecheck`, `build` |
| **Phase 6** | **Chat, Notifications, Report/Block & Admin** | Per-loan Realtime chat with phone/email auto-masking, Notifications screen, Report & Block RLS enforcement, full Admin Portal (directory, reports, hide listings, suspend users, edit zones/departments/meetup points) | Masking + RBAC tests, `lint`, `typecheck`, `build` |
| **Phase 7** | **PWA, Privacy/Terms, Deletion & Polish** | Installable PWA offline shell, India DPDP-aware Privacy & Terms pages, account deletion RPC (anonymises loans, purges PII), accessibility basics, empty/loading/error states | Component + a11y tests, `lint`, `typecheck`, `build` |
| **Phase 8** | **Security Hardening & E2E** | Full RLS audit tests (User A vs User B), storage bucket isolation tests, rate-limit checks, `npm audit`, Playwright 2-user full borrow-cycle E2E, clearly-labelled demo seed script | Full unit + Playwright E2E + security audit |
| **Phase 9** | **Production Deploy (`pupadosi.com`)** | Vercel Hobby deploy, `pupadosi.com` + `www.pupadosi.com` DNS setup, Supabase Site/Redirect URLs, Resend SPF/DKIM domain verification, mobile HTTPS camera/QR smoke test, backup/handover README | Live HTTPS smoke test checklist |
