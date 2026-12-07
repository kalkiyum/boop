# Boop firmware

ESP32-S3 firmware for the Boop device (PlatformIO, Arduino framework). It holds the device's signing key, shows every request on the OLED, and signs only after a physical tap or hold.

What it does:

- **Daily permission.** Receives a permission bundle, rebuilds and checks its Merkle root itself, pages through every agent's limits and payees on the screen, and signs after a hold. When wired to a computer it can also build and publish a renewal itself from the device page.
- **Payments.** Rebuilds each sponsored CCD transfer from its fields, checks it against the active permission and its own spend records, then asks for a countdown or a hold. Unknown payees always need a hold and show the full address.
- **Vault.** Signs and sends `activate`, `pause`, `resume` and `recall` messages for the vault contract from the owner account.
- **Chain watch.** On Wi-Fi it reads its agents' wallets and the owner account every 12 s and shows each payment, in red if it did not approve it.
- **Device page and Wi-Fi.** Serves `http://boop.local`, a setup hotspot for joining Wi-Fi from a phone, and an authenticated link to the laptop supervisor.
- **Idle screen.** Status (key, Wi-Fi, permission epoch and time left, budget left), and after 20 s of quiet a pair of robot eyes; a press brings the status back.

## Source

| File | Role |
| --- | --- |
| `src/main.cpp` | Keys, permission bundles, payment and vault requests, button and screen, serial commands, status JSON |
| `src/chain_watch.cpp` | Chain watch task (core 0), HTTPS to Concordium's wallet-proxy |
| `src/wifi_link.cpp` | Wi-Fi join, signed beacons, HMAC-authenticated link to the supervisor |
| `src/web_page.cpp`, `src/web_assets.h` | Device page, setup hotspot page, HTTP routes |
| `src/wallets.cpp` | Agent wallet keys kept on the device (import, show, delete) |
| `src/chain_roots.h` | Pinned root certificates for wallet-proxy |
| `test-native/` | Native check that the firmware's HMAC matches the laptop's (`sh firmware/test-native/check.sh`) |

## Wiring

Disconnect power while wiring. Use the board's printed GPIO labels, not header positions.

| Connection | ESP32-S3 |
| --- | --- |
| OLED VCC | 3V3 |
| OLED GND | GND |
| OLED SDA | GPIO8 |
| OLED SCL | GPIO9 |
| Button, one contact | GPIO4 |
| Button, other contact | GND |

A four-leg tactile button has two internally connected pairs: use two legs that connect only while pressed. The firmware uses the internal pull-up. Parts list: [HARDWARE.md](HARDWARE.md).

## Build and flash

From the repository root, with Python 3:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install platformio==6.1.18
.venv/bin/pio run -d firmware -e boop-sh1106 -e boop-ssd1306      # build both display profiles
.venv/bin/pio device list                                          # find the port
.venv/bin/pio run -d firmware -e boop-sh1106 -t upload --upload-port SERIAL_PORT
.venv/bin/pio device monitor --port SERIAL_PORT --baud 115200
```

Either USB connector works for flashing: the USB-to-UART ("COM") port or the native USB ("OTG") port. Only the native port counts as "wired" for editing from the device page. If no port appears, hold BOOT, tap RESET, release BOOT and list again.

The default profile is SH1106. If the screen stays blank or looks shifted, flash `boop-ssd1306`. The board preset is overridden in `platformio.ini` for 16 MB flash and 8 MB PSRAM.

## Keys and storage

On first boot the device generates its Ed25519 signing key from the hardware random number generator, before the radio starts. Only the public key leaves the device (`payment-key`). Enroll it on the owner account as described in [docs/DEVICE_ENROLLMENT.md](../docs/DEVICE_ENROLLMENT.md).

State lives in NVS namespaces: `boop-pay-test` (signing key), `boop-bundle` (active permission), `boop-req` and `boop-pay-state` (request records and spend), `boop-pub` (published permission), `boop-vault` (vault state), `boop-owner`, `boop-watch` (chain watch positions), `boop-wifi` (network and pairing key) and the agent wallet store. **NVS is not encrypted and secure boot is off:** anyone holding the device can read its keys. Testnet only.

## Serial commands

The same commands work over USB serial and over the authenticated Wi-Fi link (except `wifi-*`, which are USB only). Lines are printable ASCII, LF-terminated, at most 511 characters.

- `key`, `payment-key`: public keys. `state`, `bundle`, `vault-state`, `renew-state`, `chain`: status.
- `pay <requestId> <epoch> <agentId> <sender> <sponsor> <recipient> <microCCD> <nonce> <expiry>`: account addresses as 64 lowercase hex, request id as 64 lowercase hex. The device rebuilds a sponsored transferWithMemo (memo = request id, energy 669). Emits `BOOP_PAY_PENDING <digest> <recipient> <sponsor> countdown|hold`. Countdown: 15 s, any touch vetoes. Hold: 1.5 s approves, a tap declines. Ends with `BOOP_PAYSIG <digest> <signature>` or `BOOP_PAY_DONE <digest> vetoed|declined|expired|aborted`; a repeated request returns the stored result. Error checks in order: `unavailable`, `invalid_payment`, `sender_not_enrolled`, `no_bundle`, `records_unreadable`, `epoch_mismatch`, `agent_not_allowed`, (redelivery or `request_conflict`), `busy`, `amount_limit`, `nonce_window`, `invalid_expiry`, `self_reference`, `payee_not_allowed`, `lease_expired`, `agent_budget`, `total_budget`, `request_log_full` (32 per epoch).
- `link <digest> <chainTime>`: heartbeat for the waiting request; 6 s without one drops it. `state`: epoch, spend, nonce, countdowns, records and per-agent spend. `pay-result <digest> paid <txhash>|failed` is display-only. `cancel` with nothing pending replies `BOOP_STATUS Idle`.
- `bundle-begin <epoch> <issuedAt> <expiresAt> <totalBudget> <leafCount>`, then `bundle-leaf <hex>` per leaf in agent order, then `bundle-commit <expected root>`: stage a daily permission bundle (encoding in `packages/protocol/src/bundle.ts`). Rejects epochs not above the active one (`bundle_superseded`), issue times before the active one (`bundle_stale`), windows over one day (`bundle_window`), budgets over 10 CCD, more than 4 leaves, malformed leaves, labels or limits, the owner as payee, duplicate or unsorted agents and a root that differs from the device's own (`bundle_root_mismatch`); any error aborts staging. On commit the OLED pages (3 s each) through the summary, each agent's limits with changes against the active bundle, and each payee's full address; after the last page it shows `Hold: <8 hex>`, and a 1.5 s hold within 180 s stores the bundle in NVS and emits `BOOP_BUNDLE_SIG <envelope hash> <signature>`. Host flow: `npm run bundle:activate -- PORT policies/FILE.json`.
- `fund <requestId> <epoch> <agentId> <sender> <sponsor> <microCCD> <nonce> <expiry>`: top-up of the agent's wallet. No recipient field: the device uses the wallet in its stored leaf, limits the amount to the wallet cap and counts it against the budgets. Always a hold.
- `bundle`: active epoch, expiry, budget, spend and envelope hash, or `BOOP_BUNDLE none`.
- `vault …`: vault messages (activate, pause, resume, recall), each shown on the screen and sent from the owner account after a hold.
- `cancel`: discard the pending request.

## Wi-Fi link protocol

A second host link next to USB (`src/wifi_link.cpp`). USB-only commands:

- `wifi-set <ssid hex> <password hex or -> <pairing key, 64 hex>`: stores them in
  NVS `boop-wifi` and joins. Use `npm run wifi:pair`, which generates the key.
- `wifi-key <pairing key, 64 hex>`: pairs a laptop, keeping the saved network
  (`npm run wifi:pair -- PORT --key-only`).
- `wifi-host <name or IPv4> <port>` / `wifi-host -`: connect to a supervisor at a
  fixed address instead of by beacon (`npm run wifi:pair -- PORT --host …`).
- `wifi-setup`: open the setup hotspot now.
- `wifi-clear`, `wifi-status`.

The device joins the network, listens on UDP 4023 for `BOOP_HOST <port> <host IPv4> <tag>`, where the tag is the first 16 bytes of `HMAC(key, "boop:wifi:beacon" | "<port> <ip>")` and the IP must be the sender's, and
connects to that host only while no request is pending. Handshake:
`BOOP_HELLO <device nonce>`, `AUTH <host nonce> <HMAC(key, "boop:wifi:host" |
nonces)>`, `OK <HMAC(key, "boop:wifi:device" | nonces)>`; session key
`HMAC(key, "boop:wifi:session" | nonces)`. Then every line in either direction
is `F <seq> <line> <first 16 bytes of HMAC(session, D|H, u64 seq, line)>`. A
wrong tag, a skipped or repeated sequence, or a malformed line ends the link.
The host pings every 2 s and the device drops a host silent for 10 s. Lines from
Wi-Fi run through the same command handler as USB, except `wifi-*`. Everything
the device prints goes to both links. Not encrypted; the NVS key is not protected
(testnet only). `sh firmware/test-native/check.sh` builds the HMAC calls natively
and compares them with the host.

## Chain watch, setup hotspot and device page

`src/chain_watch.cpp`: a FreeRTOS task on core 0 (the button loop runs on core
1). While the device is on Wi-Fi it reads, every 12 s, from
`wallet-proxy.testnet.concordium.com` over HTTPS (roots in `src/chain_roots.h`:
Amazon Root CA 1 and Starfield Services Root G2): `/v0/accNonce/<owner>` and
`/v1/accTransactions/<wallet>?order=ascending&from=<last id>` for each agent
wallet of the active bundle (first read: newest id only, as a baseline). Bodies
stream through ArduinoJson with a filter. Events go to the main loop through a
queue; `main.cpp` labels them from the bundle (payee names, caps) and decides
alerts:

- owner nonce advanced past one this device approved: "Owner paid … / Boop
  signed nN"; past one it did not: red `OWNER SPENT!` (the other key was used);
- agent wallet paid a payee not in its leaf, or above its `autoCap`: red;
- first round after boot with stored positions: "While you were away".

USB/Wi-Fi command `chain` prints the last 8 notices (`BOOP_CHAIN_LOG`) and
`BOOP_CHAIN_STATE`; new ones are printed as `BOOP_CHAIN alert|seen <time>
title | line | line`. `state` adds `chain= seen= flagged=`. NVS: `boop-watch`
(positions), `boop-owner` (owner nonce checked). Nothing here can sign.

`src/web_page.cpp`: Arduino `WebServer` on port 80.

- Setup hotspot `Boop-Setup-XXXX` (no network saved, button held 3 s at
  power-on, or `wifi-setup`; closes after 10 minutes). WPA2, 12-character
  password on the OLED only; captive DNS to 192.168.4.1. `POST /wifi` stores a
  proposal and returns a 4-digit code; the main loop turns it into a
  `Settings` request (`CHANGE WIFI? code NNNN`, full name, seen nearby or not)
  that only a 1.5 s hold accepts. The hotspot stays up 5 s after saving so the
  page can show the result.
- On the owner's network: `http://boop.local` (mDNS) — read-only status page;
  `/status.json` is built in `main.cpp` (`webStatusJson`). Every route checks
  the Host header (`boop.local`, the device's IP, 192.168.4.1).

## Bus diagnostics

Startup samples GPIO8/9 with internal pull-ups and probes non-reserved I2C addresses at 100 kHz and 10 kHz, with normal and reversed SDA/SCL assignments. It restores SDA=8/SCL=9 afterward. Reset to repeat after correcting wiring. Runtime `d` diagnostics were removed so they cannot interrupt an approval. No other pins are probed or driven.

A high pin reading cannot prove jumper continuity or OLED supply voltage. An address ACK establishes communication at that moment, not visible panel operation. No device ACK is different from a display-driver mismatch.

If the boot log shows an answer only with SDA and SCL reversed, swap those two wires. Captures are in `diagnostics/`.

