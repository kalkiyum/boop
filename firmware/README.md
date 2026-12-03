# Boop firmware bring-up

Target: confirmed ESP32-S3 N16R8 (16 MB flash, 8 MB PSRAM). Tactile buttons and jumper wires are available. This firmware displays a fixed demo request and signs a domain-separated test message after a fresh physical press. It does not authorize or send payments. Amplifier and microphone are not enabled.

## Wire OLED and button

Disconnect USB power while wiring. Use the board's printed GPIO labels, not header position numbers.

| Connection | ESP32-S3 |
| --- | --- |
| OLED VCC | 3V3 |
| OLED GND | GND |
| OLED SDA | GPIO8 |
| OLED SCL | GPIO9 |
| Tactile button contact A | GPIO4 |
| Tactile button contact B | GND |

A four-leg tactile button has two internally connected pairs. Use contacts that are disconnected when released and connected only when pressed; verify with continuity mode if unsure. Firmware uses an internal pull-up. Leave audio modules disconnected for this first test. See `HARDWARE.md` for the full inventory and reserved audio pins.

## Install and build

Run from the repository root. Python 3 is required. The virtual environment is ignored by Git.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install platformio==6.1.18
.venv/bin/pio run -d firmware -e boop-sh1106 -e boop-ssd1306
.venv/bin/pio device list
```

The board preset defaults to N8 without PSRAM, so `platformio.ini` explicitly overrides flash capacity and QIO/OPI memory settings for N16R8. Bring-up deliberately keeps the lower 8 MB partition layout; it does not need to consume all flash. Platform and display library versions are pinned.

## Flash and monitor

Keep the confirmed working COM connection, or connect a data-capable USB cable to the native USB connector (often labeled USB/OTG). This build enables native USB CDC. Diagnostics now print on the USB-to-UART connector too; native USB receives them when connected. Either connector can be used for monitoring.

Identify the actual serial port with `pio device list`, then substitute its path below; `SERIAL_PORT` is a placeholder, not a real device:

```sh
.venv/bin/pio run -d firmware -e boop-sh1106 -t upload --upload-port SERIAL_PORT
.venv/bin/pio device monitor --port SERIAL_PORT --baud 115200
```

If the native USB port is absent, hold BOOT, tap RESET, release BOOT, then list ports again. After upload, the native USB serial port may re-enumerate under a different name. Do not select a Bluetooth serial port. No automatic flashing is performed by the build command.

The display is listed as SH1106 or SSD1306. The default profile selects SH1106, not automatic controller detection. If the confirmed wiring and detected I2C address are correct but text is blank/shifted, flash `boop-ssd1306` instead. The scanner accepts exactly one OLED at 0x3C or 0x3D; missing/ambiguous addresses leave display initialization disabled and button diagnostics available. Restart after fixing wiring. Display initialization is not proof of visible output.

## Physical acceptance checks

- Serial reports 16777216 flash bytes. `ESP.getPsramSize()` reports usable PSRAM heap, which can be slightly below 8388608 bytes; observed 8386279 bytes on the detected 8 MB module. The diagnostic accepts a 7–8 MiB usable heap as a sanity range, not a physical capacity measurement.
- Exactly one expected OLED address appears; the selected profile displays legible text.
- OLED shows BOOP / SIGNING TEST, DEMO 0.05 CCD, data-service and NO FUNDS WILL MOVE.
- Each tactile button press increments the serial counter once; only a pending request can produce a signature.
- Holding the button does not repeat; a button held at boot must first be released.
- Without OLED, firmware still reports button activity instead of hanging.
- Record the working display profile, serial port and actual results in `BUILD_LOG.md`.

Basic OLED/button checks were user-confirmed November 25. Held-at-boot and disconnected-display edge checks remain pending. Device signing has separate acceptance below. Do not enable secure-boot eFuses or export private keys during bring-up.

## Upstream references

- [PlatformIO ESP32-S3 board configuration](https://docs.platformio.org/en/latest/boards/espressif32/esp32-s3-devkitc-1.html)
- [U8g2 display constructors](https://github.com/olikraus/u8g2/wiki/u8g2setupcpp)

## Bus diagnostics

Startup samples GPIO8/9 with internal pull-ups and probes non-reserved I2C addresses at 100 kHz and 10 kHz, with normal and reversed SDA/SCL assignments. It restores SDA=8/SCL=9 afterward. Reset to repeat after correcting wiring. Runtime `d` diagnostics were removed so they cannot interrupt an approval. No other pins are probed or driven.

A high pin reading cannot prove jumper continuity or OLED supply voltage. An address ACK establishes communication at that moment, not visible panel operation. No device ACK is different from a display-driver mismatch.

The scanner releases Wire before U8g2 initialization: U8g2 configures GPIOs before calling Wire.begin, so leaving the previous bus initialized prevented correct pin routing in the tested setup. The November 25 capture in `diagnostics/2026-11-25-oled.txt` shows address 0x3C, completed initialization and live heartbeats after this fix. The user subsequently confirmed visible output with the SH1106 profile.

## Physical signing demo

Build/upload as above, close any serial monitor, then run from the repository root:

```sh
npm ci
npm run hardware:demo -- /dev/cu.usbmodem5D011208551
```

The host prints the public key and an eight-character code. Check the OLED shows the same code, DEMO 0.05 CCD and data-service, then release and press the GPIO4 button within 60 seconds. The host verifies the Ed25519 signature with Node crypto and checks a changed challenge fails. It prints a public proof record suitable for the diagnostics directory. A later run can pin the previously recorded public key as the final command argument. First contact is trust-on-first-use, not authenticated owner binding.

The Python serial transport uses pyserial installed by PlatformIO. The Node host generates a fresh 32-byte challenge. Lines must use LF, printable ASCII, maximum 511 characters; separate bounded buffers are used for the two serial interfaces. Commands:

- `key`: demo public key only.
- `payment-key`: testnet payment public key (enrolled November 27 at credential 0/key 1 of `39mPWD5…ZrgVi8`).
- `pay <agentId> <sender> <sponsor> <recipient> <microCCD> <nonce> <expiry>`: account addresses as 64 lowercase hex (raw 32 bytes), decimals without leading zeros. Requires an active bundle (`no_bundle`). Rejects a sender other than the enrolled owner account, amounts of 0 or above the agent's per-payment cap (and the 1 CCD firmware ceiling), unknown agents (`agent_not_allowed`), recipients not in that agent's leaf (`payee_not_allowed`), agent or total budget overruns (`agent_budget`, `total_budget`), a transaction expiry outside the bundle window (`lease_expired`), nonce reuse or more than 16 ahead (`nonce_reused`, `nonce_window`), self-references and malformed input. It rebuilds the V1 sponsored transfer itself (energy 635), shows `PAY <amount> CCD`, `To: <label>`, `By: <agent>`, `Fee 0. Left <agent allowance after this>` and a digest code, and emits `BOOP_PAY_PENDING <digest> <recipient> <sponsor>`. After a 2 s minimum view, a release and a fresh press within 60 s, it reserves the spend, persists the nonce, signs and emits `BOOP_PAYSIG <digest> <signature>`. `pay-result <digest> paid <txhash>|failed` is display-only (`Reported by host`). `cancel` with nothing pending replies `BOOP_STATUS Idle`.
- `bundle-begin <epoch> <issuedAt> <expiresAt> <totalBudget> <leafCount>`, then `bundle-leaf <hex>` per leaf in agent order, then `bundle-commit <expected root>`: stage a daily permission bundle (encoding in `packages/protocol/src/bundle.ts`). Rejects epochs not above the active one (`bundle_superseded`), issue times before the active one (`bundle_stale`), windows over one day (`bundle_window`), budgets over 10 CCD, more than 4 leaves, malformed leaves, labels or limits, the owner as payee, duplicate or unsorted agents and a root that differs from the device's own (`bundle_root_mismatch`); any error aborts staging. On commit the OLED pages (3 s each) through the summary, each agent's limits with changes against the active bundle, and each payee's full address; after the last page it shows `Press: <8 hex>`, and a press within 180 s stores the bundle in NVS and emits `BOOP_BUNDLE_SIG <envelope hash> <signature>`. Host flow: `npm run bundle:activate -- PORT policies/FILE.json`.
- `fund <agentId> <sender> <sponsor> <microCCD> <nonce> <expiry>` (M3, flashed December 2, not yet exercised): top-up of the agent's wallet. No recipient field: the device uses the wallet from its stored leaf, limits the amount to the wallet cap and counts it against the agent and total budgets. Same press, nonce, expiry and `pay-result` rules as `pay`; screens `FUND` / `FUNDED`. Bundles are format 2 and show a wallet page per agent (`bundle_wallet` on an invalid wallet).
- `bundle`: active epoch, expiry, budget, spend and envelope hash, or `BOOP_BUNDLE none`.
- No-press checks: `npx tsx scripts/hardware-bundle-cases.ts pre|active ...` + `scripts/hardware-pay-check.py`.
- `demo <64 lowercase hex characters>`: show the fixed demo; rejects malformed requests and replacement while busy.
- `cancel`: discard pending request.

Device reconstructs UTF-8 bytes (no trailing newline):

```text
["boop:hardware-demo:v1","testnet","CCD","data-service","50000","<challenge>"]
```

The challenge is an identifier, not an opaque digest. No other amount, recipient, asset or network is accepted. A release observed after request arrival is required before a fresh press; waiting 60 seconds cancels. One request emits at most one signature. Missing OLED at boot disables signing; an address ACK is checked again before signing. ACK is not proof of visible pixels. Host disconnect is bounded by the request timeout, not instantly detected. Re-submitting the same challenge requires another physical press; no persistent replay ledger exists in this demo.

The device generates a test-only Ed25519 seed with ESP hardware RNG while the early-boot ADC entropy source is enabled, before RF/audio initialization. The seed persists in the `boop-demo` NVS namespace and is never exported by the application. NVS is unencrypted; physical flash extraction and replacement firmware remain threats. Never fund this demo identity. Key ownership, payment encoding, durable replay/nonce state and settlement are future work. No eFuses are changed.

Sources: [Ed25519 API](https://rweather.github.io/arduinolibs/classEd25519.html), [ESP32-S3 RNG and entropy restrictions](https://docs.espressif.com/projects/esp-idf/en/v4.4/esp32s3/api-reference/system/random.html).

## Testnet payment candidate (November 27)

Startup creates a separate Ed25519 seed in `boop-pay-test` NVS. The original
`boop-demo` identity is preserved. Only the candidate public key is exported;
its temporary RAM seed is wiped after public-key derivation. Invalid stored seed
length/read fails closed instead of silently replacing an existing identity.
NVS remains unencrypted, and replacement firmware can read it: testnet only.

Read public keys, reject unsupported commands and verify both survive a reset:

```sh
.venv/bin/python scripts/hardware-keys.py /dev/cu.usbmodem5D011208551
```

Missing/restored OLED regression (pass the pinned demo public key). `missing`
expects no I2C ACK, `display_initialized=0` and `BOOP_ERROR unavailable` for a
fresh demo request; `restored` expects ACK at 0x3C and an initialized display:

```sh
.venv/bin/python scripts/hardware-oled-check.py /dev/cu.usbmodem5D011208551 missing DEMO_PUBLIC_KEY_HEX
.venv/bin/python scripts/hardware-oled-check.py /dev/cu.usbmodem5D011208551 restored DEMO_PUBLIC_KEY_HEX
```

This resets the board and cancels any pending demo. Close other serial tools first.
The candidate is **not an account address**, is not enrolled and cannot sign
transactions in this firmware. Do not send funds to it. Account enrollment,
on-device verification of the enrollment details, transaction validation and
persistent spending state remain necessary. See `docs/DEVICE_ENROLLMENT.md`.
