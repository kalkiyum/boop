# Boop

Hardware supervision for AI agents that spend money. One human approves a daily permission bundle; small funded wallets support unattended work, while larger payments require the device.

Boop was previously named Leash. The hackathon checkpoint has been submitted. Available hardware: ESP32-S3 N16R8, 128×64 I2C OLED, button, MAX98357A amplifier, 4 Ω 3 W speaker and INMP441 microphone. OLED/button wiring and the SH1106 display profile are physically confirmed; see `firmware/HARDWARE.md`.

## Run the foundation

Requires Node.js 22 and npm.

```sh
npm ci
npm run check
npm test
npm run demo
```

The demo only classifies payment scenarios. It does not connect to a device, move funds, verify identity, or write to Concordium. Protocol unit tests use ephemeral software keys; the separate hardware demo uses a device-held test key.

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

Milestones 1 to 4 are complete on Concordium testnet, with evidence in `docs/evidence/` and `firmware/diagnostics/`: device key enrollment, signed permission bundles anchored on chain, an agent with a CIS-8004 badge buying a paid service (x402), and device-controlled owner payments with a countdown, physical veto, hold approval, durable request records and per-agent and fleet caps. M5 adds a local dashboard (http://127.0.0.1:4021 while the supervisor runs) and an audit log anchored on chain. M6 adds a repeatable attack demo (`npm run attack`) and `docs/TRUST.md`. To run the demo: `npm run demo:live`, then follow the dashboard (`docs/DEMO.md`). The board connects over USB or, once paired, over Wi-Fi. M8 makes the board stand on its own, as in the PRD: on Wi-Fi (set up from a phone through its own hotspot) it reads its agents' wallets and the owner account itself, shows each payment on the OLED, flags spending the owner never allowed, counts down to the end of the daily permission, and serves a read-only status page at http://boop.local. Remaining: M7 video and submission. See `docs/MILESTONES.md`.

Owner payments go through the supervisor, which holds the serial port and no key. With a device and an activated bundle: `npm run seller`, `npm run supervisor -- PORT BUNDLE.json`, then `npm run agent:buy -- BUNDLE.json AGENT [SERVICE]`.

The policy evaluator is a pure function, not a payment authorization system. Its caller must verify the signed lease and recipient identity, atomically reserve funds, prevent replay, and obtain the required device authorization before settlement. See the architecture document before wiring it to money.

## Scope

Testnet only. Start with two agents and one paid service, then expand to five agents if time permits. Voice control, offline pools, wearable hardware, production key protection and a contract vault are deferred.

Expiry stops cooperating sellers from accepting stale permissions; it does not freeze funds already held by an agent. The ESP32 prototype is not production secure hardware.

## Read-only testnet check

```sh
npm run testnet:check
npm run testnet:check -- --registry
npm run testnet:check -- PUBLIC_TESTNET_ACCOUNT_ADDRESS
npm run testnet:check -- PUBLIC_TESTNET_ACCOUNT_ADDRESS DEVICE_PUBLIC_KEY_HEX
```

The first command checks network identity and finalized block access. Use `--registry` to verify the CIS-8004 and CIS-8 deployment at that finalized block. The optional public address adds a finalized balance and nonce lookup. With a device public key, the report also shows credential key matches and signing thresholds. See `docs/INTEGRATIONS.md` for retained evidence and remaining integration gates.

### Browser wallet connection check

Run `npm run wallet:check` and open http://127.0.0.1:8787 in the browser with
Concordium Wallet installed. Unlock it, select Testnet and connect the previously
verified public account. This local diagnostic requests connection only, never a
signature or transaction. Account/key enrollment is still pending; see
[device enrollment](docs/DEVICE_ENROLLMENT.md).
