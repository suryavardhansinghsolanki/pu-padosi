# PU Padosi — New Laptop Transfer, Requirements & Resume Guide

> **Use this file first whenever switching to a new laptop or handing off to any AI assistant (Antigravity, Claude Code, Codex, Cursor).**
> It brings together all laptop prerequisites, `.env.local` setup, locked requirements, current completion status, and the only remaining step (**Phase 9**).

---

## 1. Current Project Status at a Glance

- **GitHub Repository:** `https://github.com/suryavardhansinghsolanki/pu-padosi.git` (`main` & `feature/accountability` synced)
- **Live Vercel Staging App:** `https://pu-padosi.vercel.app/` (auto-deploys on every push to `origin/main`)
- **Completed & Verified (`0001`–`0020`):**
  - Core Phases **0–8** (Auth OTP + `@poornima.edu.in` 3-layer domain lock, Onboarding, Listings + Explore + Wishlist, Ask-First Requests + Realtime Offers, Loans State Machine + 2-min HMAC QR Handover, Karma Ledger + Badges + Streaks + Leaderboard, Realtime Masked Chat + Notifications + Report/Block + Admin Portal, PWA + DPDP Privacy/Terms + Account Deletion, E2E + Seed Scripts).
  - Pre-Deploy Security & Performance Audit (`0014`), Advisor/RLS Hardening (`0019`, `0020`), and **Accountability Phases 1–7** (`0012`, `0013`, `0015`–`0018`: Policy Config, Loan Events, Sanctions, Check-Ins, No-Show, Attested Pickup Fallback, Extensions, Overdue Borrow Lock, Structured Disputes + Evidence + Different-Admin Appeals, Karma Stakes, Trust Visibility, Anti-Abuse & Money Safeguard).
  - Live-camera-only **Full HD (`1920×1080`) Add Photo** flow on `AddItemPage.tsx` (clicking **Add Photo** opens the live camera directly with **Flash**, **Flip Camera**, and **Auto-Lighting / Continuous AF+AE+AWB**, compressing EXIF/GPS-stripped photos `< 300 KB`).
  - Live Supabase DB (`0001`–`0020` + `supabase/seed/0001_campus_config.sql`) applied & verified via `npm run verify:rls`.
- **ONLY Pending Work Left:** **Phase 9 — Custom `.com` Domain (`pupadosi.com` + `www.pupadosi.com`), Resend SPF/DKIM DNS + Auth Email Rate Limit Increase, & Real-Phone HTTPS QR Smoke Test**.

---

## 2. Software Prerequisites on the New Laptop

Install these before opening the workspace:

1. **Node.js 22 LTS** + **npm** (matches CI version; verify with `node -v` and `npm -v`)
2. **Git** (`git --version`)
3. **Code Editor / AI IDE:** VS Code, Google Antigravity, Claude Code, or Codex
4. **Accounts needed for Phase 9 / Admin ops:** GitHub, Supabase, Vercel, Resend, and your domain registrar (for `pupadosi.com`)

---

## 3. Moving the Project to the New Laptop

### Option A — Copying the `Theme Like Poornima` Folder Directly (USB / Local Transfer)
1. Copy the entire `Theme Like Poornima` folder (including hidden `.env.local` and `.git/`).
2. Open terminal inside the folder on the new laptop:
   ```powershell
   npm ci
   npx playwright install chromium
   git config core.hooksPath .githooks
   ```
   *(Running `npm ci` refreshes native binaries safely for the new PC and runs `prepare` to activate `.githooks/`.)*

### Option B — Fresh `git clone` from GitHub
1. Clone and install:
   ```powershell
   git clone https://github.com/suryavardhansinghsolanki/pu-padosi.git "Theme Like Poornima"
   cd "Theme Like Poornima"
   npm ci
   npx playwright install chromium
   ```
2. **Restore `.env.local` (CRITICAL — `.env.local` is gitignored and NOT on GitHub):**
   - Copy `.env.local` privately from your old laptop (USB / encrypted note — **never** commit or share publicly), **or** run:
     ```powershell
     Copy-Item .env.example .env.local
     ```
     and paste your keys from Supabase Dashboard (**Project Settings → API**) and your service configs.

### `.env.local` Variables Reference (from `.env.example`)

| Variable | Scope | Notes |
| :--- | :--- | :--- |
| `VITE_APP_NAME` | Browser (`VITE_`) | Keep `"PU Padosi"` |
| `VITE_ALLOWED_EMAIL_DOMAIN` | Browser (`VITE_`) | Keep `"poornima.edu.in"` |
| `VITE_APP_URL` | Browser (`VITE_`) | `http://localhost:5173` locally; Vercel/custom HTTPS URL in production |
| `VITE_SUPABASE_URL` | Browser (`VITE_`) | Supabase Project URL |
| `VITE_SUPABASE_ANON_KEY` | Browser (`VITE_`) | Supabase `anon` / publishable key (safe in browser; data protected by RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Local scripts only** | Needed only for `verify:rls` / `seed:admins` — NEVER prefix `VITE_` or commit |
| `RESEND_API_KEY` | **Server/Dashboard** | Configure inside Supabase Auth Custom SMTP (optional local note only) |
| `QR_SIGNING_SECRET` | **Server/Dashboard** | Generated in Supabase `private.app_secrets` (`0004`); never expose in frontend |
| `ADMIN_SURYA_*` / `ADMIN_SAKSHI_*` | **Local bootstrap only** | Used only by `npm run seed:admins` when intentionally provisioning admins |
| `DEMO_SEED_PASSWORD` | **Staging/Local only** | Used only by `npm run seed:demo` — NEVER run against production |

---

## 4. Verify Everything Works on the New Laptop

Run these commands inside `Theme Like Poornima`:

```powershell
npm run lint
npm run typecheck
npm test
npm run build
npm run security:audit
npm run security:secrets
npm run test:e2e
npm run verify:rls
npm run dev
```

### Windows Git Push Note (If `git push` Gives Schannel TLS Error)
If Git on Windows prints `schannel: SEC_E_UNTRUSTED_ROOT`, push using OpenSSL backend (never disable TLS verification):
```powershell
git -c http.sslBackend=openssl push origin main feature/accountability
```
Note that `.githooks/pre-commit` and `.githooks/pre-push` automatically run `scripts/git-secret-guard.mjs` before every commit and push to block `.env.local` or secret leaks.

---

## 5. Locked Project Requirements & Guardrails (Do Not Break)

1. **Free-Tier Only:** Supabase Free Tier, Vercel Hobby, Resend Free Tier, GitHub Free Tier (only `.com` domain is paid in Phase 9).
2. **3-Layer `@poornima.edu.in` Lock:** Enforced in client Zod validation (`src/lib/env.ts`), Auth trigger (`is_allowed_campus_email()`), and RLS (`is_verified_campus_user()`). Student login uses passwordless **6-digit Email OTP**; Admins have a separate password tab.
3. **Privacy & RBAC:**
   - Never expose student `email` or `room_number` to peers (`public_profiles` security-invoker view exposes safe campus fields only).
   - Every photo upload strips EXIF/GPS metadata and compresses under `~300 KB` (`FULL_HD_MAX_DIMENSION = 1920`).
   - Listing photos (`AddItemPage.tsx`) use **Direct Live Camera Only** (`Add Photo` → Full HD camera with Flash, Flip Camera, Continuous AF/AE/AWB + Adaptive Lighting; File/Folder pickers paused).
   - Server Postgres RPCs + triggers own all loans, QR tokens, `karma_ledger`, `sanctions`, disputes, and admin audit logs.
4. **Database Migration Rule:** Migrations `0001`–`0020` are already applied; put any future DB changes into `0021_...` onward.
5. **Branding & Safeguards:** Official Poornima University assets (`public/assets/pu-logo.jpg`, `public/assets/pu-campus.jpg`), Navy `#0D2B6B` / Gold `#F5B700` theme, free-sharing payment warnings, and *"Not an official Poornima University service"* footer.

---

## 6. Key Project Docs Index (All Already in This Repo)

| File | Purpose |
| :--- | :--- |
| [`AI_HANDOFF.md`](./AI_HANDOFF.md) | Master AI entrypoint, complete schema/file inventory, locked decisions, and Phase 9 queue |
| [`AGENTS.md`](./AGENTS.md) / [`CLAUDE.md`](./CLAUDE.md) | Rules and verification gates for Codex, Antigravity, and Claude Code |
| [`README.md`](./README.md) | Local dev, environment table, Supabase setup, and deployment overview |
| [`docs/PROGRESS.md`](./docs/PROGRESS.md) | Complete phase-by-phase build log (`0001`–`0020`) |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Mermaid system & ER diagrams, loan state machine, RBAC & security model |
| [`docs/ACCOUNTABILITY_DESIGN.md`](./docs/ACCOUNTABILITY_DESIGN.md) | Detailed rules, policy defaults, disputes, stakes, and sanctions spec |
| [`docs/PRE_DEPLOY_AUDIT_HANDOFF.md`](./docs/PRE_DEPLOY_AUDIT_HANDOFF.md) | Pre-deploy security, E2E, Web Vitals & launch checklist |
| [`docs/TOOLS_USED.md`](./docs/TOOLS_USED.md) | Full stack, libraries, services & AI attribution (Hackathon Rules 17 & 21) |
| [`docs/SETUP_ACCOUNTS_GUIDE.md`](./docs/SETUP_ACCOUNTS_GUIDE.md) | Step-by-step account provisioning guide (Supabase, Resend, Vercel, GitHub) |

---

## 7. Prompt to Paste in Any AI on Your New Laptop

```text
Read NEW_LAPTOP_SETUP.md and AI_HANDOFF.md first.
Verify the repo locally (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run security:audit`), then help me execute Phase 9 (connect pupadosi.com + www.pupadosi.com on Vercel, verify Resend SPF/DKIM, update Supabase Site/Redirect URLs, and run the final mobile HTTPS smoke test).
```
