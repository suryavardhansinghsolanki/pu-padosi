# Agent / Codex / Antigravity Handoff Instructions — PU Padosi

> **START HERE:** Read [`AI_HANDOFF.md`](./AI_HANDOFF.md) FIRST for the complete repository map, branch state (`main` live on Vercel), locked decisions, and the only remaining step (**`Phase 9` Custom `.com` Domain & Post-Launch Checks** — all Core Phases 0–8 and Accountability Phases 1–7 across `0001`–`0020` are complete).

See also [`CLAUDE.md`](./CLAUDE.md) and [`docs/PROGRESS.md`](./docs/PROGRESS.md).

## When the User Says "complete all pending work"
1. Read `AI_HANDOFF.md` Section 0, Section 2 (locked decisions — do NOT re-ask), and Section 4 (Pending Work Queue).
2. Work strictly one phase at a time from `AI_HANDOFF.md` / `docs/ACCOUNTABILITY_DESIGN.md`.
3. Never edit applied SQL migrations (`0001`–`0020`); add new numbered migrations (`0021_...`) and give the user a clear SQL summary before live execution.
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
- Keep `main` (`https://pu-padosi.vercel.app/`) deploy-safe; develop any future multi-step work on a feature branch before merging.
- Never commit `.env.local`, service-role keys, or admin passwords to Git.
