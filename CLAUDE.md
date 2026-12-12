# AI Assistant Instructions — PU Padosi

This repository is built strictly **one phase at a time** for **PU Padosi** (`https://pupadosi.com`), a free C2C lend/borrow PWA for Poornima University students.

## Where to Resume
1. Read `docs/PROGRESS.md` first to see which phases are done and what is next.
2. Read `docs/PROJECT_OVERVIEW.md`, `docs/ARCHITECTURE.md`, and `docs/EXECUTION_PLAN.md` before writing code.

## Non-Negotiable Working Rules
1. **One Phase at a Time:** Complete only the active phase. At the end of the phase, run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` (plus Playwright E2E in Phase 8+), fix all failures, report what was built / how to test manually / what is pending, and **STOP** for user approval (`"next"`).
2. **No Fake Claims:** Never mark something done unless it actually works and is tested. Never claim unbuilt features exist.
3. **Never Commit Secrets:** Never write real API keys, service-role keys, or admin passwords into source files, SQL migrations, or `.md` files. Use `.env.example` and `.env.local` (gitignored).
4. **Domain Lock (`@poornima.edu.in`):** Enforce lowercase + trim + exact `@poornima.edu.in` suffix in **three places**: client validation (`zod`), Supabase Auth hook/trigger, and Postgres RLS policies.
5. **Strict RBAC & Privacy:**
   - Students see only their own private profile fields (`email`, `room_number`, `admission_year`, personal settings) and public fields of others (`display_name`, `year_label`, `department`, `zone`, `karma_balance`, `badges`).
   - Admins provisioned through `scripts/seed-admins.mjs` or any user with `role = 'admin'` have access to the Admin Portal, reports, moderation, and user directory via audited RLS/RPC functions.
   - Auto-mask phone numbers and emails typed in per-loan chat.
6. **Server-Side Business Logic:** Loan state transitions, QR token verification (2-min expiry, single-use, HMAC-signed), and append-only `karma_ledger` mutations MUST happen in Postgres functions/triggers or Edge Functions—never trust client-side writes for Karma or loan states.
7. **Keep Docs & Commits Updated:** Update `docs/PROGRESS.md`, `docs/ARCHITECTURE.md`, and `docs/TOOLS_USED.md` as changes are made, and commit after working steps with clear messages.
8. **100% Free Tier Only:** No paid APIs, no payment gateways, no native apps. Keep code simple, readable, and well-commented so every team member can explain it.
