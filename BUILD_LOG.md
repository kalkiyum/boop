# Boop build log

Append dated session entries here. This file records implementation history and decisions; `docs/MILESTONES.md` owns the detailed acceptance checklist, and `handover.md` owns the latest continuation instructions. Never include keys, seed phrases or credentials.

## Milestone baseline — November 24, 2026

| Milestone | Target | Status | Required evidence |
| --- | --- | --- | --- |
| M1 Foundation and integration proof | Day 1 | In progress | OLED/button, verified hardware signature, real testnet payment |
| M2 Daily permission bundle | Day 2 | Not started | Device-confirmed bundle and seller proof rejection tests |
| M3 One real purchase | Day 3 | Not started | Agent receives paid service; expired lease refused |
| M4 Device controlled spending | Day 4 | Not started | Actual signed settlement, physical veto, replay prevention |
| M5 Fleet view and evidence | Day 5 | Not started | Consistent UI/device/chain state and audit evidence |
| M6 Attack and recovery verification | Day 6 | Not started | Repeatable attack and restart/disconnect tests |
| M7 Reproducible demo and submission | Day 7 | Not started | Clean setup, video and submission package |

## November 24, 2026 — Foundation and continuity

### Confirmed inputs

- Product renamed from Leash to Boop.
- User has submitted the hackathon checkpoint.
- User has ESP32, OLED, physical button and speaker. Exact models/wiring are not yet known.
- Seven-day build scope accepted; testnet only, with voice, offline pools, wearables and vault deferred.
- Main checkout: `/Users/mac/Public/freelance/hackathon/boop`.
- Active linked worktree: `/Users/mac/.paradev/worktrees/boop/start-project-tell-understand-6f2ad749`.
- Shared origin: `git@kalki:kalkiyum/boop.git`; development branch: `plan-boop-build-6f2ad749`.
- User authorized pushing code and requested daily pushes and a Claude Code handover.

### Implemented

- Node 22 / TypeScript foundation, pinned dependency lockfile, CI checks, local demo.
- Permission validation, integer budget checks, four payment tiers, deterministic permission bytes.
- Twelve tests covering policy boundaries and Ed25519 permission tampering.
- Seven milestone checklists, architecture/security boundaries, integration research and hardware bring-up notes.
- Shared agent instructions, Claude entry point and handover document.

### Validation

- Foundation: `npm run check` passed; `npm test` passed all 12 tests; `npm run demo` produced expected six scenario classifications.
- TypeScript initially needed explicit Node types; fixed and revalidated.
- No hardware flash, hardware signing, testnet payment, registry registration or hosted application has occurred.
- CI configuration exists; a successful hosted CI run has not yet been verified.

### Decisions and remaining work

- Policy evaluation is classification only. Signature/proof verification, persistent reservations, replay protection and settlement enforcement are still required.
- Funded wallets remain spendable after lease expiry; renewals must cap balances rather than accumulate allowances.
- Device must validate transaction contents and bundle summaries; never sign an opaque host-provided digest.
- Next: identify hardware and account state, bring up OLED/button, verify device signature, then prove real device-signed settlement.
- Git delivery: foundation and continuity commit `9b19d4e` successfully pushed to `origin/plan-boop-build-6f2ad749`; upstream tracking configured. Type checking, all 12 tests and all six demo scenarios revalidated before committing. No merge into main.

## November 24, 2026 — Hardware inventory confirmed

- Recorded ESP32-S3 N16R8 (16 MB flash, 8 MB PSRAM), INMP441, MAX98357A, 4 Ω 3 W speaker and 1.3-inch 128×64 I2C OLED. User-listed subtotal: ₹1,377.
- Added `firmware/HARDWARE.md` with a proposed GPIO allocation, staged bring-up steps and official hardware references. Pin allocation remains conditional on actual board layout.
- Updated README, M1 checklist, integration notes and handover. M1 remains in progress; no firmware built/flashed or physical tests performed.
- Unresolved: exact board revision/pin labels, SH1106 versus SSD1306, external button wiring and USB serial device. The microphone is available but voice remains out of MVP scope.
- Validation: documentation diff reviewed; no executable code changed. No repeat protocol tests needed for this inventory-only update.
- Next: get board/OLED photos or product links, connect bare ESP32 over USB, then confirm wiring and begin OLED/button firmware.
- Delivery: commit and push this inventory update on the existing development branch; verify final delivery using Git history/remote.

## Future session entry template

Copy this structure for the next session; leave earlier entries intact.

```text
Date and session:
Milestone and status:
Changes:
Validation and evidence:
Decisions:
Blockers or user inputs:
Next action:
Git branch and delivery status (verify with Git):
```
