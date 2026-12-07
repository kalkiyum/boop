# Boop: hackathon submission

## One line

A small hardware device with one screen and one button that keeps AI agents inside the spending limits you set, enforced by a vault smart contract on Concordium.

## The problem

AI agents are starting to pay for data, APIs and services on their own. To do that they need money, and today that means handing them a wallet key. Then one bad prompt, a malicious website or a hacked laptop can drain it. Spending limits written in software don't help much, because the same compromised software can ignore them. The only alternatives are trusting the agent completely or approving every payment by hand.

## What Boop does

- **Daily permission, approved on the device.** Once a day the owner reviews each agent's budget, per-payment caps and allowed shops on the device's screen and holds the button. The device signs the permission (a Merkle tree, one leaf per agent) with its own key, which is enrolled on the owner's Concordium account, and publishes its commitment on chain.
- **A vault contract enforces it.** Agents' money sits in a Rust smart contract on Concordium. The device activates each day's permission in the vault itself. The contract checks every agent payment against the permission, the payee list, the caps and the day's budget. An agent holding its own key still cannot exceed them.
- **Tiers of control.** Small payments go through automatically from the vault. Medium payments show a 15-second countdown that any tap vetoes. Large payments need a deliberate hold. A shop the owner never listed shows up on the screen with its full address, and only a hold pays it.
- **One button stops everything.** A 3-second hold pauses every agent in the vault, on chain, at once. The vault then refuses all agent payments until the owner resumes.
- **Always watching.** On Wi-Fi the device reads its agents' wallets and the owner account itself, with the laptop closed, shows every payment on its screen, and flags anything it did not approve.
- **Real agents, no keys exposed.** An MCP server lets agents such as Claude Code buy through Boop. The model never sees a key and cannot choose the payee or the amount.

## Concordium technology used

- **Smart contract:** the `boop_vault` contract (Rust, `concordium-std`) at `<13267,0>` on testnet: `activate`, `pay`, `admin` (pause, resume, recall) and `deposit`.
- **Account keys and account-message signatures:** the device's Ed25519 key is a second key on the owner's account. The vault and sellers verify its signatures against the keys on chain.
- **Agent Registry and Verified by Concordium badge (CIS-8004):** each agent has an on-chain identity bound to its wallet, with an anchored Agent Card carrying the Verified by Concordium badge (Concordium's checker: [badge check](https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9VhVuktN1gB7miPMpj), valid) and a "supervised by Boop" entry naming the vault.
- **Agent Registry MCP server:** sellers also ask Concordium's registry MCP server (`check_badge`) before accepting a payment; an invalid badge is refused.
- **x402 in CCD:** agents pay HTTP APIs with the x402 `exact` scheme for native CCD.
- **Sponsored transactions:** the seller pays fees, so agents need no CCD for gas.
- **RegisterData:** daily permission commitments and the audit log are anchored on chain.

## Proof (Concordium testnet)

| What | Transaction |
| --- | --- |
| Device key enrolled on the owner account | [`ad987f1b…`](https://ccdexplorer.io/testnet/transaction/ad987f1bb0e7d9e509b603a26156d8376c528c4bb4a33a11f0c96829171d49f1) |
| Agent identity minted in the registry (CIS-8004) | [`27b594b2…`](https://ccdexplorer.io/testnet/transaction/27b594b2f553a302d4f03186335e5661e4cd516e7e35ef205cf7c920ea6befa8) |
| Agent Card with the Verified by Concordium badge anchored | [`f8525748…`](https://ccdexplorer.io/testnet/transaction/f8525748e10a4ed91da89240e8a360a6032876b0d7ea5bf8540a7c59a8b1b5d0) |
| Vault created | [`01683c82…`](https://ccdexplorer.io/testnet/transaction/01683c82a6712e8c4a9721e53c357a554b2dc612035af8c3632f3e16d5c70f61) |
| Daily permission published by the device | [`c76301cc…`](https://ccdexplorer.io/testnet/transaction/c76301cc1c6ebf6465e58312203489f82939b3f14669620d33ec7ab7bebc371b) |
| Device activates its permission in the vault | [`3ca58711…`](https://ccdexplorer.io/testnet/transaction/3ca58711873075fd061bbf09a67f073c79faef8c32869ab4ede5c81d18e7b1a3) |
| Small payment from the vault, no touch | [`662d267f…`](https://ccdexplorer.io/testnet/transaction/662d267fa9156b22f7fee57c56c5190822e5a8a4d81f050fef59c8607076ba85) |
| Countdown payment, untouched | [`06ff98eb…`](https://ccdexplorer.io/testnet/transaction/06ff98eb92dbbb5d2e914de6db4c40adb45921bb93e310f4c0b5056e275bb730) |
| 0.30 CCD approved with a hold | [`793a17e7…`](https://ccdexplorer.io/testnet/transaction/793a17e7427e81409f4314a2ef3ad09afedebf16a39dc1bf65f95795f77cf6a3) |
| New payee approved with a hold | [`09356706…`](https://ccdexplorer.io/testnet/transaction/093567060e0acd6c0aaa935aa2aa7e4c55bae01abffaccfff5c4d4585a7dc6fa) |
| Vault paused / resumed from the device | [`85b0eae3…`](https://ccdexplorer.io/testnet/transaction/85b0eae39f8b33ab491d3e7efd672f42a38d7dc875680119b67e708f338f8825) / [`35100a32…`](https://ccdexplorer.io/testnet/transaction/35100a3277bc930cb7d341b302c9d3a710b2d3ed28a28fb9e8a0a835b39116c3) |
| Purchase made by Claude Code through MCP | [`26d1f201…`](https://ccdexplorer.io/testnet/transaction/26d1f2017746b9da4d0d9bbf6b1d5688687c36b01668d955270104a09e17e5c0) |
| Audit log anchored | [`991d2cab…`](https://ccdexplorer.io/testnet/transaction/991d2cab7caadc08b2344df3405886701e322c749c2fc7c3e73da764ec831ab9) |

Attack demo: 23 attacks by a malicious agent and a hacked laptop, all refused, owner account unchanged ([record](evidence/2026-12-04-attack-demo.json)). Full records: [`docs/evidence/`](evidence).

## How to run it

See the [README](../README.md): `npm ci && npm test && npm run demo` runs without hardware. The full hardware demo is in [DEMO.md](DEMO.md).

## Honest limits

From [TRUST.md](TRUST.md), in short: an ESP32 with unencrypted flash, not a secure element; the device key is one of two keys on a 1-of-2 account, so not exclusive custody; funds already in an agent's own wallet are outside the vault's control; the chain is read from one node without proofs; the contract is not audited; testnet only.

## Roadmap to mainnet

1. A secure element, or flash encryption with secure boot, and a 2-of-2 or device-only account key policy.
2. An independent audit of the vault contract.
3. Separate sponsor, publisher and seller accounts; several nodes or a light client.
4. Speaker alerts and grouped notifications for larger agent fleets.
