# Codex / Agent Handoff Instructions — PU Padosi

See [CLAUDE.md](./CLAUDE.md) for the complete set of rules, and start by reading [docs/PROGRESS.md](./docs/PROGRESS.md).

## Quick Verification Commands
```bash
npm run lint
npm run typecheck
npm test
npm run build
```

## Key Invariants
- Work strictly one phase at a time from `docs/EXECUTION_PLAN.md` and stop after each phase gate report.
- Maintain `docs/PROGRESS.md`, `docs/ARCHITECTURE.md`, and `docs/TOOLS_USED.md`.
- Enforce `@poornima.edu.in` domain lock at UI, Auth hook/trigger, and RLS layers.
- Never commit `.env.local`, service-role keys, or admin passwords to Git.
