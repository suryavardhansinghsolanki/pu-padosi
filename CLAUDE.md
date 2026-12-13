# AI Assistant Instructions — PU Padosi (Claude Code & Universal)

> **CRITICAL HANDOFF ENTRYPOINT:** Before doing anything else, read [`AI_HANDOFF.md`](./AI_HANDOFF.md) completely!
> If the user asks **`"complete all pending work"`** (or says `"next"`), follow Section 0 & Section 4 of `AI_HANDOFF.md` strictly one phase at a time.

## Mandatory Working Rules
1. **Read First:** Start by reading [`AI_HANDOFF.md`](./AI_HANDOFF.md) (exact branch state, file map, locked decisions, and ordered pending queue) and [`docs/ACCOUNTABILITY_DESIGN.md`](./docs/ACCOUNTABILITY_DESIGN.md) when working on Accountability Phases 5–7.
2. **One Phase at a Time & Gate Commands:** Complete one phase cleanly, then run:
   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run build
   npm run security:audit
   ```
   Also run `npm run test:e2e` for UI/flow/E2E phases. Fix every failure before reporting.
3. **Never Claim Unverified Work:** Report only verified commands, files, and behaviors. Never modify already-applied SQL migrations (`0001`–`0016`) — create new additive migrations (`0017_...`, `0018_...`). Summarize new SQL for the user to run in Supabase SQL Editor.
4. **Security & Privacy Invariants:** Enforce `@poornima.edu.in` domain lock (client, Auth trigger, RLS), server-side state machines/Karma/QR HMAC, EXIF/GPS image stripping (`src/lib/imageMetadata.ts`), zero secrets in code/logs/`.md`, and 100% free tier.
5. **Docs & GitHub Sync:** Keep `AI_HANDOFF.md`, `docs/PROGRESS.md`, `docs/ARCHITECTURE.md`, and `docs/TOOLS_USED.md` updated, and commit/push tested work cleanly (never touch live `main` with half-finished phase code).
