# Agent / Codex / Antigravity Handoff Instructions — PU Padosi

> **START HERE:** Read [`AI_HANDOFF.md`](./AI_HANDOFF.md) FIRST for the complete repository map, branch state (`feature/accountability` vs Vercel `main`), locked decisions, and exact pending work queue (`Accountability Phases 5–7` -> `Phase 9`).

See also [`CLAUDE.md`](./CLAUDE.md) and [`docs/PROGRESS.md`](./docs/PROGRESS.md).

## When the User Says "complete all pending work"
1. Read `AI_HANDOFF.md` Section 0, Section 2 (locked decisions — do NOT re-ask), and Section 4 (Pending Work Queue).
2. Work strictly one phase at a time from `AI_HANDOFF.md` / `docs/ACCOUNTABILITY_DESIGN.md`.
3. Never edit applied SQL migrations (`0001`–`0016`); add new numbered migrations (`0017_...`, `0018_...`) and give the user a clear SQL summary before live execution.
4. Keep `AI_HANDOFF.md`, `docs/PROGRESS.md`, `docs/ARCHITECTURE.md`, and `docs/TOOLS_USED.md` updated and push verified commits to GitHub (`git -c http.sslBackend=openssl push ...` on Windows if Schannel fails; never disable TLS verify).

## Quick Verification Commands
```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run security:audit
```

## Key Invariants
- Enforce `@poornima.edu.in` domain lock at UI, Auth trigger, and RLS layers.
- Keep `main` (`https://pu-padosi.vercel.app/`) deploy-safe; develop Accountability Phases 5–7 on `feature/accountability` before merging.
- Never commit `.env.local`, service-role keys, or admin passwords to Git.
