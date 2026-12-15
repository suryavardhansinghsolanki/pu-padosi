# PU Padosi

> **Student-built project. Not an official Poornima University service.**

PU Padosi is a free, non-monetary campus sharing app for Poornima University students. It helps students find or request everyday academic and hostel items, then coordinate a more accountable handover within a verified campus community.

**Built by Team Nexora** | Target domain: `pupadosi.com` | Access restricted to verified `@poornima.edu.in` accounts

## The problem

Students often need an item for only a day or a few weeks: a calculator before an exam, a lab coat, a charger, notes, or sports gear. Buying every short-term need is wasteful, while requests buried in group chats make it hard to find help and keep track of returns.

PU Padosi brings item discovery, borrow requests, and handover coordination into one campus-focused app. QR records, condition evidence, reminders, and moderation tools help participants manage the exchange transparently.

## What students can do

- **Find and offer items:** browse listings, filter by category and campus zone, save items, and make or respond to borrow requests.
- **Coordinate a loan:** agree on a meetup point, use private per-loan chat, and record pickup and return through short-lived QR handovers.
- **Record item condition:** capture photos and checklists at handover; the app keeps the evidence associated with the loan.
- **Handle missed meetups:** check in at the meetup point, report a no-show, or use the lender-attested pickup flow with a borrower response window.
- **Build campus trust:** view server-recorded Karma, return streaks, badges, and the campus leaderboard. Karma is non-monetary and cannot be redeemed for money.
- **Stay safer:** report or block users, receive loan reminders, and use admin-reviewed moderation for reports and disputes.

## Typical student journey

1. A student signs in with a Poornima University email OTP and completes their campus profile.
2. They browse an item or post a request. Another student offers to lend an available item.
3. Both students coordinate a public meetup through the loan chat.
4. At pickup and return, the app records the handover, item condition, and checklist. If plans go wrong, participants can check in, report a no-show, or raise a dispute for review.

## Trust, privacy, and safety

- **Campus-only access:** `@poornima.edu.in` validation is enforced in the app, Supabase Auth/database logic, and Row Level Security (RLS).
- **Private student details:** room numbers and email addresses are not exposed through the public profile view. Students see only the profile details needed for campus sharing.
- **Server-checked transactions:** loan status changes, handover verification, Karma entries, and moderation actions use database functions and policies rather than trusting browser-only state.
- **Time-limited handover QR:** QR tokens are single-use and expire quickly; participant permissions restrict access to loan evidence and photos.
- **Safer photo uploads:** uploaded images are checked and stripped of EXIF/GPS metadata before storage.
- **Account controls:** students can report or block users and request account deletion. The app removes personal data while retaining anonymised records needed for loan integrity.

PU Padosi helps document and moderate exchanges; it cannot guarantee that a physical item will be returned or independently recover money or property.

## How it is built

```mermaid
flowchart LR
  Student[Student browser / installable PWA] --> Web[React app; Vercel planned]
  Web --> Auth[Supabase Auth: email OTP]
  Web --> DB[Supabase Postgres: RPCs, triggers, RLS]
  Web --> RT[Supabase Realtime: requests and chat]
  Web --> Storage[Supabase Storage: private item and handover photos]
  Auth --> SMTP[Custom SMTP provider]
  DB --> Audit[Loan events, Karma ledger, admin audit]
```

There is no separate application server to deploy. The browser app uses the public Supabase client key; database permissions and sensitive state transitions are enforced by Supabase. The domain serves the web app, while Supabase hosts authentication, database, realtime updates, and photo storage.

| Area | Main tools |
| --- | --- |
| Web app | React 19, TypeScript, Vite, Tailwind CSS, React Router |
| Installable app | `vite-plugin-pwa` |
| Backend services | Supabase Auth, PostgreSQL, RLS, SQL functions/triggers, Realtime, Storage |
| Handover and photos | `qrcode`, `html5-qrcode`, `browser-image-compression`, image metadata sanitizer |
| Quality | ESLint, TypeScript, Vitest, React Testing Library, Playwright, custom security/RLS audit scripts |

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the data model and security design, and [docs/TOOLS_USED.md](./docs/TOOLS_USED.md) for the complete tools and AI disclosure.

## Project status

Core Phases 0–8, Pre-Deploy Security & Performance Audit (`0014`, `0019`, `0020`), and Accountability Phases 1–7 (`0012`–`0018`) are complete and merged into `main` (`https://pu-padosi.vercel.app/`). Pending operator steps are applying any unapplied Supabase migrations in order (`0001`–`0020` on a fresh database, or missing files in numeric order + `supabase/seed/0001_campus_config.sql`), running `npm run verify:rls`, and linking the custom `.com` domain (`pupadosi.com`) once registered. See [AI_HANDOFF.md](./AI_HANDOFF.md), [docs/PROGRESS.md](./docs/PROGRESS.md), and [docs/PRE_DEPLOY_AUDIT_HANDOFF.md](./docs/PRE_DEPLOY_AUDIT_HANDOFF.md).

## Run locally

Requirements: Node.js 22 (the CI version), npm, and a Supabase project.

```bash
npm ci
```

Create `.env.local` from the template:

```powershell
Copy-Item .env.example .env.local
```

On macOS/Linux:

```bash
cp .env.example .env.local
```

Set the client configuration values in `.env.local`:

| Variable | Purpose | Visibility |
| --- | --- | --- |
| `VITE_APP_NAME` | App display name | Public |
| `VITE_ALLOWED_EMAIL_DOMAIN` | Campus email domain; keep `poornima.edu.in` | Public |
| `VITE_APP_URL` | Local or deployed app URL | Public |
| `VITE_SUPABASE_URL` | Supabase project URL | Public |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon/publishable client key | Public; protect data with RLS |

Values prefixed with `VITE_` are bundled for the browser. **Never** put a Supabase `service_role` key, SMTP password, provider API key, QR signing secret, or admin password in a `VITE_*` variable or commit a real secret to Git. Keep local secrets in ignored `.env.local`; configure Auth SMTP credentials in Supabase. See [SECURITY.md](./SECURITY.md).

Start the development server:

```bash
npm run dev
```

### Supabase setup

For a **new** database, apply the SQL files in `supabase/migrations/` in exact numeric order (`0001`–`0020`), then run `supabase/seed/0001_campus_config.sql`. For an existing project, apply only the missing migrations in numeric order (`0013` → `0014` → `0015` → `0016` → `0017` → `0018` → `0019` → `0020`); do not rerun earlier applied migrations unless starting cleanly on a fresh database.

Configure Supabase Auth with the local URL `http://localhost:5173` and allow that origin in Redirect URLs. For student OTP delivery, configure a custom SMTP provider in Supabase Auth; the built-in sender is restricted and intended for development. Add the deployed HTTPS URLs to Site URL and Redirect URLs after deployment.

If admin accounts are needed, `npm run seed:admins` uses the service-role key and bootstrap passwords from local `.env.local`. Run it only when you intend to create or update those admin accounts; it can reset existing admin passwords. Change bootstrap passwords after first login. Never run `npm run seed:demo` against production.

## Quality checks

Run the repository checks before proposing a release:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Additional checks:

```bash
npm run security:audit
npm run verify:rls
npm run test:e2e
```

`verify:rls` needs credentials for a Supabase project and must be run locally. The CI workflow runs install, lint, typecheck, tests, and build without cloud secrets.

## Deploy with Vercel, Supabase, and `pupadosi.com`

1. Import the GitHub repository into Vercel and select the approved release branch.
2. Set the build command to `npm run build` and output directory to `dist`.
3. Add these Vite variables in Vercel's Production environment: `VITE_APP_NAME`, `VITE_ALLOWED_EMAIL_DOMAIN`, `VITE_APP_URL` (`https://pupadosi.com`), `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`.
4. Add `pupadosi.com` and `www.pupadosi.com` under Vercel **Settings → Domains**. Apply the exact DNS records Vercel shows at your domain registrar (typically `A` `@` → `76.76.21.21` and `CNAME` `www` → `cname.vercel-dns.com`, or the exact values displayed in your Vercel Domains panel) and wait for automatic HTTPS/TLS provisioning.
5. In Supabase **Authentication → URL Configuration**, set **Site URL** to `https://pupadosi.com` and add `https://pupadosi.com/**`, `https://www.pupadosi.com/**`, and `https://pu-padosi.vercel.app/**` to **Redirect URLs**.
6. In Resend (**Domains → Add Domain**), add `pupadosi.com`, publish the SPF (`TXT`) and DKIM (`TXT`/`CNAME`) records at your registrar, verify the domain, and update Supabase **Auth → SMTP Settings** to `noreply@pupadosi.com` (`smtp.resend.com`, port `465` or `587`, username `resend`, password = your Resend API key).
7. On a real phone over HTTPS (`https://pupadosi.com`), run a full smoke test: student OTP login, onboarding, item/photo upload (compression), requests, loan chat, pickup/return camera QR scanning, meetup check-in, and dispute submission.

The domain points to the web app; it does not host the database. Supabase continues to provide Auth, Postgres, Realtime, and Storage. Keep DNS and registrar access protected, and preserve existing mail records when changing DNS.

## Backup, Export & University Handover

- **Database & Evidence Backups (Free Tier):** Supabase Free Tier does not include automated Point-in-Time Recovery. Schedule weekly exports via `pg_dump` (using the Supabase connection string) or Supabase Dashboard **Table Editor → Export as CSV** for `profiles`, `listings`, `loans`, `karma_ledger`, `loan_events`, `loan_disputes`, `sanctions`, and `admin_audit_logs`. Note that Supabase Free projects pause after 7 days of zero traffic unless active.
- **Handing Over to Poornima University / Next Maintainers:**
  1. Transfer or add university maintainers to the **GitHub** repo, **Vercel** team/project, **Supabase** organization, and **Resend** account.
  2. Update `zones`, `departments`, and `meetup_points` anytime via `/admin` → **Config** (no code deploy needed).
  3. Rotate `private.app_secrets` (`qr_hmac_secret`), Supabase `service_role` key, Resend API key, and bootstrap admin passwords after handover.
  4. Promote new faculty/student admins via `/admin` or `profiles.role = 'admin'` and remove departing maintainers.

## Project links

- **[Master AI Handoff & Pending Work Guide](./AI_HANDOFF.md)** *(Start here for Antigravity / Claude / Codex / Cursor)*
- [Project overview and product rules](./docs/PROJECT_OVERVIEW.md)
- [Architecture and database/security model](./docs/ARCHITECTURE.md)
- [Progress and phase gates](./docs/PROGRESS.md)
- [Pre-deploy audit handoff](./docs/PRE_DEPLOY_AUDIT_HANDOFF.md)
- [Tools and AI disclosure](./docs/TOOLS_USED.md)
- [Security policy and vulnerability reporting](./SECURITY.md)

## Team Nexora

- Surya Vardhan Singh Solanki
- Sakshi Singh
- Anaya Sharma
- Ishu Goyal

<!-- README presentation update by Codex per user request; no application code or other files changed. -->
