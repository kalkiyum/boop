# Boop: submission draft

## One line

A hardware button for AI agents that spend money. Small payments run from capped
agent wallets, larger ones wait 15 seconds for a veto or need a deliberate hold,
and the board refuses anything outside the owner's signed daily permission.

## What it does (testnet, live)

- **Daily permission, signed on the device.** The owner reviews every agent's
  limits and payees on the OLED and holds the button. The ESP32 signs a Merkle
  bundle with its key, which is enrolled on the owner's Concordium account. A
  commitment is published with RegisterData.
- **Agents with identity.** Each agent has a CIS-8004 badge bound to its wallet.
  Sellers verify the permission, badge and Agent Card before an x402 payment.
- **Three tiers.** Up to 0.05 CCD from the agent's own capped wallet; up to 0.1
  CCD by a 15-second countdown any touch vetoes; up to 0.3 CCD by a 1.5-second
  hold. A tap never approves.
- **The device decides.** It rebuilds each sponsored transfer itself and checks
  payee, caps, agent and fleet budgets, nonce, expiry and epoch. It keeps one
  record per request, so a retry, restart or replay never yields a second payment.
- **Evidence.** A local dashboard and a hash-chained audit log anchored on chain.

## Evidence (Concordium testnet)

| What | Transaction |
| --- | --- |
| Device key enrolled on owner account | `ad987f1b…49f1` |
| Agent purchase from its own wallet, by Claude Code via MCP | `26d1f201…` |
| Countdown payment, untouched | `20b245e2…` |
| Hold payment, 0.3 CCD | `3d4217c3…` |
| Payment after the supervisor was killed mid-countdown, paid once | `d628cc47…` |
| Bundle epoch 4 commitment | `d58d4c19…` |
| Audit log anchor | `991d2cab…` |

Full hashes and checks: `docs/evidence/`. Attack demo: 23 attacks refused, owner
nonce unchanged (`docs/evidence/2026-12-04-attack-demo.json`).

## Honest limits

See `docs/TRUST.md`. In short: an ESP32 with unencrypted flash, not a secure
element; a 1-of-2 account, so not exclusive custody; agent wallets keep their
capped funds after a lease ends; one trusted node; testnet only.

## Mainnet roadmap

1. A secure element or flash encryption with secure boot, and a 2-of-2 or
   device-only account key policy.
2. An on-chain spending contract, so the permission binds every recipient and
   not only cooperating sellers.
3. Independent sponsor, publisher and seller accounts; several nodes or a light
   client.
4. Wi-Fi relay, speaker alerts and grouped notifications for a larger fleet.
