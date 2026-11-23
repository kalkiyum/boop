# Boop

Hardware supervision for AI agents that spend money. One human approves a daily permission bundle; small funded wallets support unattended work, while larger payments require the device.

Boop was previously named Leash. The hackathon checkpoint has been submitted. Available hardware: ESP32-S3 N16R8, 128×64 I2C OLED, button, MAX98357A amplifier, 4 Ω 3 W speaker and INMP441 microphone. Board specification, tactile buttons and jumpers are confirmed; OLED profile and physical wiring remain to be verified; see `firmware/HARDWARE.md`.

## Run the foundation

Requires Node.js 22 and npm.

```sh
npm ci
npm run check
npm test
npm run demo
```

The demo only classifies payment scenarios. It does not connect to a device, move funds, verify identity, or write to Concordium. Test signing keys are ephemeral software keys.

## Project map

- `handover.md`: current state and exact continuation steps for Codex or Claude Code.
- `BUILD_LOG.md`: milestone baseline, decisions, validation and session history.
- `AGENTS.md` / `CLAUDE.md`: shared working instructions and daily push routine.
- `packages/protocol/src`: permission validation, payment policy, deterministic signing bytes.
- `packages/protocol/test`: policy boundaries and signature tampering tests.
- `scripts/demo.ts`: local payment classification examples.
- `docs/MILESTONES.md`: seven-day implementation plan and acceptance gates.
- `docs/ARCHITECTURE.md`: component boundaries and security decisions.
- `docs/INTEGRATIONS.md`: official sources and unresolved integration checks.
- `firmware/README.md`: hardware bring-up requirements.

## Current status

Milestone 1 is in progress. The TypeScript foundation and local tests exist. OLED/button bring-up firmware is implemented with two selectable display drivers; physical testing remains pending. Device signing, testnet settlement, registry registration, Merkle bundles, persistent reservations, coordinator, and dashboard are not implemented yet.

The policy evaluator is a pure function, not a payment authorization system. Its caller must verify the signed lease and recipient identity, atomically reserve funds, prevent replay, and obtain the required device authorization before settlement. See the architecture document before wiring it to money.

## Scope

Testnet only. Start with two agents and one paid service, then expand to five agents if time permits. Voice control, offline pools, wearable hardware, production key protection and a contract vault are deferred.

Expiry stops cooperating sellers from accepting stale permissions; it does not freeze funds already held by an agent. The ESP32 prototype is not production secure hardware.
