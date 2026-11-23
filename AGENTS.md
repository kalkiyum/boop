# Boop working instructions

Read `handover.md`, `docs/MILESTONES.md`, `docs/ARCHITECTURE.md`, and the latest entry in `BUILD_LOG.md` before continuing work. Product name is Boop; Leash is the previous name.

## Session continuity

- Keep `docs/MILESTONES.md` as the authoritative acceptance checklist.
- Append a dated entry to `BUILD_LOG.md` after each meaningful work session: changes, validation, decisions, blockers, and next action. Never record secrets.
- Update `handover.md` with current implementation state, active branch, checks and exact next tasks before ending the session or switching assistants.
- Never mark a milestone complete without evidence for its exit criteria. Policy simulation, software signatures and mocked transactions are not hardware/testnet proof.

## Daily Git routine

The user authorized commits and pushes and requested daily pushes. At the end of each active development day, and after meaningful completed work, review the diff, run appropriate checks, update the continuity files, commit with a descriptive message, and push the current development branch to origin. Set its upstream on the first push. Do not force-push, merge into main, or publish credentials. Preserve unrelated user changes.

Verify the pushed remote branch matches local HEAD. If push fails, retain the local commit and report the exact blocker. Daily pushes are a working convention, not a scheduled background job; do not claim a future push will happen without an active session or configured automation.

## Validation and scope

Use Node.js 22, `npm ci`, `npm run check`, `npm test`, and `npm run demo`. Test security-sensitive changes at meaningful boundaries. Hardware requires confirmed board and wiring details. No production funds, root keys in host files, blind digest signing, or irreversible eFuse operations during bring-up. Read architecture trust boundaries before connecting the policy evaluator to settlement.
