<p align="center">
  <img src="docs/brand/boop-logo.png" alt="Boop" width="220">
</p>

<h3 align="center">A physical brake for AI agents that spend money.</h3>

<p align="center">
  One screen, one button, enforced on <a href="https://www.concordium.com">Concordium</a>.
</p>

---

AI agents can now pay for things on their own: data, APIs, services. To do that they need money, and handing an agent a wallet key means it can spend all of it. One bad prompt, a malicious website or a hacked laptop is enough. Limits written in software don't help much, because the same compromised software can ignore them.

**Boop** is a small hardware device that sits on your desk, between your agents and your money. Once a day you approve each agent's budget and the shops it may pay, with a hold on the button. The device signs that permission, publishes it on Concordium, and a **vault smart contract** enforces it on chain. Small payments go through automatically, bigger ones need a tap or a hold, an unknown shop needs your decision, and one long press pauses every agent, instantly, on chain.

<table align="center">
  <tr>
    <td align="center" width="50%">
      <img src="docs/brand/boop-prototype.jpg" alt="The Boop prototype: an ESP32-S3 board, an OLED showing Boop's idle eyes, and one button on a breadboard"><br>
      <b>Working prototype</b><br>
      <sub>The device every demo and testnet transaction in this repository runs on.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/brand/boop-production-concept.jpg" alt="Concept render of a production Boop device: a small dark enclosure with a colour screen and one mint button"><br>
      <b>Production concept</b><br>
      <sub>A render of how a finished device could look. For representation purposes only.</sub>
    </td>
  </tr>
</table>

> Testnet prototype. Everything below runs on Concordium testnet with test CCD. See [What Boop does and does not protect](docs/TRUST.md) before trusting it with anything.

## Contents

- [How it works](#how-it-works)
- [Built on Concordium](#built-on-concordium)
- [Try it without hardware](#try-it-without-hardware)
- [Build your own device](#build-your-own-device)
- [Run the full demo](#run-the-full-demo)
- [Using the device](#using-the-device)
- [Connect an AI agent (MCP)](#connect-an-ai-agent-mcp)
- [Proof on testnet](#proof-on-testnet)
- [Security model](#security-model)
- [Repository map](#repository-map)

## How it works

```mermaid
flowchart LR
    A[AI agent] -- "x402 purchase" --> S[Seller / paid API]
    A -- "small payment" --> V[(Vault contract<br/>on Concordium)]
    V -- "pays within today's permission" --> S
    A -- "bigger payment or new shop" --> L[Laptop supervisor<br/>holds no keys]
    L -- "request" --> D{{Boop device<br/>screen + button}}
    D -- "signed only after tap / hold" --> S
    D -- "daily permission, pause, resume" --> V
    D -. "watches every payment" .-> C[(Concordium testnet)]
```

| Payment | What happens | What you do |
| --- | --- | --- |
| **Small** (up to 0.05 CCD) | The agent pays from the vault on its own. The contract checks the permission, the payee list and today's limit. | Nothing |
| **Medium** (up to 0.10 CCD) | The device shows **AUTO PAY** with a 15-second countdown. | Let it run to pay, or tap once to **VETO** |
| **Large** (up to 0.30 CCD) | The device shows **PAY** and waits. | Hold to approve; a tap declines |
| **Unknown shop** | The agent cannot pay it alone. The device shows **NEW PAYEE** with the full address. | Hold to pay once; a tap refuses |
| **Stop everything** | The device sends a pause to the vault. Nothing pays from it until you resume. | Hold 3 s on the idle screen, then hold to confirm |

Thresholds are set per agent in the daily permission; the values above are the demo's.

**The daily permission.** Each agent gets a daily cap, a per-payment cap, thresholds for the tiers above and a list of up to three payees. The device pages through every value on its screen; a hold signs the whole set (a Merkle tree, one leaf per agent) with the device's own key. The commitment goes on chain, and the device activates the permission in the vault itself. A permission lasts one day at most and epochs only go up, so an old permission can never come back.

**The device on its own.** On Wi-Fi the device watches the chain itself, with the laptop closed: it reads its agents' wallets and the owner account, shows every payment on the screen, and flags anything it did not approve (for example the owner account spending with its other key). When nothing is happening it shows a pair of robot eyes; a press shows the status screen.

## Built on Concordium

| Concordium feature | How Boop uses it |
| --- | --- |
| **Smart contract** ([`contracts/vault`](contracts/vault), Rust, `concordium-std`) | The vault holds the agents' money. Per payment it checks the Merkle proof against today's permission, the payee list, the per-payment cap, the agent's daily allowance, the total budget, validity time and pause. Only the device can activate a permission, pause, resume or recall. Testnet instance `<13267,0>`. |
| **Account keys and account-message signatures** | The device's Ed25519 key is enrolled as a second key on the owner's account. The vault and sellers verify device signatures against the owner's keys read from chain, so removing that key revokes the device everywhere. |
| **Agent Registry and Verified by Concordium badge** (CIS-8004) | Each agent has an on-chain identity bound to its wallet, with an anchored Agent Card that carries the Verified by Concordium badge and a "supervised by Boop" entry naming the vault. Sellers check it on chain before accepting a payment. |
| **Agent Registry MCP server** | Sellers, `npm run agent:register -- check` and the dashboard also ask Concordium's registry MCP server (`check_badge`) whether the agent's badge is valid; an invalid verdict refuses the payment. Live verdict for our agent: [badge check](https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9VhVuktN1gB7miPMpj). |
| **x402 payments in CCD** | Agents buy from paid HTTP APIs using the x402 `exact` scheme for native CCD. |
| **Sponsored transactions** | The seller pays the fee for vault payments and agent transfers, so agents need no gas. |
| **RegisterData** | Each daily permission's commitment and the audit log's hash are anchored on chain. |
| **Wallet proxy and gRPC node** | The device reads the chain over HTTPS; the laptop tools use a genesis-pinned gRPC node. |

## Try it without hardware

Requires Node.js 22.

```sh
npm ci
npm run check     # type check
npm test          # 85 tests: permission encoding, policy, signatures, supervisor, purchases
npm run demo      # classifies sample payments into the tiers above; no network, no device
```

Read-only checks against Concordium testnet:

```sh
npm run testnet:check                  # network identity and finalized blocks
npm run testnet:check -- --registry    # the CIS-8004 registry deployment
npm run vault -- status                # the vault: balance, paused, active permission
```

## Build your own device

**Parts** (about ₹1,000 / $12):

| Part | Notes |
| --- | --- |
| ESP32-S3 development board, N16R8 | 16 MB flash, 8 MB PSRAM |
| 1.3" 128×64 I2C OLED | SH1106 (default) or SSD1306 |
| Tactile push button | Any momentary button |
| Jumper wires, USB-C cable | A data cable, not charge-only |

**Wiring:**

| From | To ESP32-S3 |
| --- | --- |
| OLED VCC | 3V3 |
| OLED GND | GND |
| OLED SDA | GPIO 8 |
| OLED SCL | GPIO 9 |
| Button, one side | GPIO 4 |
| Button, other side | GND |

**Flash the firmware:**

```sh
python3 -m venv .venv && .venv/bin/python -m pip install platformio==6.1.18
.venv/bin/pio device list                       # find the serial port
.venv/bin/pio run -d firmware -e boop-sh1106 -t upload --upload-port /dev/cu.YOUR_PORT
```

Use `-e boop-ssd1306` if the screen stays blank or looks shifted. If the device reports no display, swap the SDA and SCL wires: its boot log names the order that answered. More detail: [firmware/README.md](firmware/README.md).

## Run the full demo

The full demo needs your own testnet accounts. Setup takes about an hour once; [docs/DEMO.md](docs/DEMO.md) walks through every step:

1. **Owner account.** Create a testnet account in Concordium Wallet and add the device's key to it as a second key (`npm run enroll:device`, see [docs/DEVICE_ENROLLMENT.md](docs/DEVICE_ENROLLMENT.md)).
2. **Sponsor account** for fees and the paid demo API, set in [`config/testnet.json`](config/testnet.json).
3. **Agent identity.** Mint a CIS-8004 badge and bind the agent's wallet: `npm run agent:register`.
4. **Vault.** `npm run vault -- deploy`, then `npm run vault -- deposit 1 --submit`.
5. **Wi-Fi.** On first boot the device opens a setup hotspot; join it from your phone and pick your network. Then pair the laptop: `npm run wifi:pair -- supervisor --key-only`.

Signing keys live only in `~/boop-secrets/`, outside the repository, and each is read only by the one tool that needs it.

Then run the demo:

```sh
npm run demo:live
```

This starts the paid demo API and the supervisor and opens a dashboard at http://127.0.0.1:4021 with a setup checklist and one button per demo step. From a terminal instead:

```sh
npm run seller                                             # paid API on port 4020
npm run supervisor -- wifi BUNDLE.json                     # relays requests to the device; holds no key
npm run agent:buy -- BUNDLE.json researcher testnet-report      # 0.05: paid from the vault
npm run agent:buy -- BUNDLE.json researcher chain-parameters    # 0.10: countdown on the device
npm run agent:buy -- BUNDLE.json researcher validator-list      # 0.30: hold on the device
npm run seller -- --shop ACCOUNT                                # a shop that is not in the list
npm run agent:buy -- BUNDLE.json researcher http://127.0.0.1:4030/report   # NEW PAYEE on the device
npm run attack -- agent BUNDLE.json                        # a malicious agent tries every trick
```

`BUNDLE.json` is today's signed permission, saved from the device page (`http://boop.local/bundle.json`).

## Using the device

**The button:**

| Screen | Tap | Hold |
| --- | --- | --- |
| Countdown (AUTO PAY) | Veto | — |
| PAY / NEW PAYEE | Decline | Approve |
| Daily permission review | Refuse | Sign |
| Idle (status or eyes) | Show the status screen | 3 s: pause or resume all agents (then hold to confirm) |

**The device page.** On your network, open **http://boop.local** (or the device's IP address). It shows today's permission and when it ends, budgets, agents, the vault, and every payment the device saw on chain. Over Wi-Fi it is read-only. With the device plugged into a computer on its native USB port, the same page can add or edit agents, payees and limits, renew the daily permission, pause or recall the vault, and store or hand out agent wallet keys. Every change still waits for a hold on the device, which shows what it is about to sign.

**Every day.** With the device plugged into a computer, renew the permission from the device page: review on the screen, hold, done. The device publishes it and updates the vault by itself. When it expires, agents stop being able to pay from the vault until you renew.

## Connect an AI agent (MCP)

[`scripts/agent-mcp.ts`](scripts/agent-mcp.ts) is an MCP server that gives an existing agent, such as Claude Code, four tools: `permission_status`, `list_services`, `buy` and `buy_url`. The model never sees a key and cannot set the payee or the amount; the device-signed permission and the device decide.

```json
{ "mcpServers": { "boop": {
  "command": "npx",
  "args": ["tsx", "scripts/agent-mcp.ts", "BUNDLE.json", "researcher"]
} } }
```

```sh
claude -p "Buy the validator list for me." \
  --mcp-config boop-mcp.json --strict-mcp-config --tools "" --allowedTools "mcp__boop__*"
```

## Proof on testnet

Every claim above was run on hardware against Concordium testnet. Full records are in [`docs/evidence/`](docs/evidence).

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
| Vault paused from the device | [`85b0eae3…`](https://ccdexplorer.io/testnet/transaction/85b0eae39f8b33ab491d3e7efd672f42a38d7dc875680119b67e708f338f8825) |
| Vault resumed from the device | [`35100a32…`](https://ccdexplorer.io/testnet/transaction/35100a3277bc930cb7d341b302c9d3a710b2d3ed28a28fb9e8a0a835b39116c3) |
| Purchase made by Claude Code through MCP | [`26d1f201…`](https://ccdexplorer.io/testnet/transaction/26d1f2017746b9da4d0d9bbf6b1d5688687c36b01668d955270104a09e17e5c0) |
| Audit log anchored on chain | [`991d2cab…`](https://ccdexplorer.io/testnet/transaction/991d2cab7caadc08b2344df3405886701e322c749c2fc7c3e73da764ec831ab9) |

The attack demo (`npm run attack`) tries 23 tricks as a malicious agent and as a hacked laptop: paying outside the list, over the caps, replaying, swapping requests, stale permissions and more. All are refused and the owner account does not move ([record](docs/evidence/2026-12-04-attack-demo.json)).

## Security model

- **The device decides.** It rebuilds every payment from its fields and signs only what it built, after checking the payee, caps, agent and total budgets, nonce, expiry and epoch. One stored record per request means a retry, restart or replay never produces a second payment.
- **The chain enforces.** Vault payments are checked by the contract, not by the seller's good will.
- **The laptop is not trusted.** The supervisor only relays and holds no key. A compromised laptop can delay requests, but cannot raise a limit, change a payee or approve anything.
- **The link is authenticated.** Over Wi-Fi every message is sequence-numbered and HMAC-tagged with a pairing key.

**Known limits:** the ESP32 has no secure element and its flash is not encrypted; the device key is one of two keys on the owner account (1-of-2), so this is not exclusive custody; money already in an agent's own wallet is outside the vault's control; the chain is read from one node without proofs; the contract is not audited. Details and the full trust table: [docs/TRUST.md](docs/TRUST.md).

## Repository map

| Path | What it is |
| --- | --- |
| [`firmware/`](firmware) | ESP32-S3 firmware (PlatformIO, Arduino): permission review and signing, payment approval, vault messages, chain watch, Wi-Fi link, device web page |
| [`contracts/vault/`](contracts/vault) | The vault smart contract (Rust) and its tests |
| [`packages/protocol/`](packages/protocol) | Permission encoding, Merkle tree, payment policy, signing bytes |
| [`packages/concordium/`](packages/concordium) | Chain access, agent client, seller, supervisor, x402, CIS-8004, vault client, audit log |
| [`scripts/`](scripts) | Command-line tools (`npm run …`), the dashboard and the MCP server |
| [`config/testnet.json`](config/testnet.json) | Accounts, demo services, agents and the vault address |
| [`docs/`](docs) | Guides and evidence (below) |

**Documentation:**

- [docs/DEMO.md](docs/DEMO.md): full setup and demo walkthrough
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, protocol formats, state and recovery
- [docs/TRUST.md](docs/TRUST.md): what each part is trusted for, and the known limits
- [docs/DEVICE_ENROLLMENT.md](docs/DEVICE_ENROLLMENT.md): adding the device key to an account
- [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md): Concordium, CIS-8004 and x402 integration notes
- [firmware/README.md](firmware/README.md): firmware internals, serial commands, Wi-Fi protocol
