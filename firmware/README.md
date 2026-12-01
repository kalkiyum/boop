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

The Python serial transport uses pyserial installed by PlatformIO. The Node host generates a fresh 32-byte challenge. Lines must use LF, printable ASCII, maximum 319 characters; separate bounded buffers are used for the two serial interfaces. Commands:

- `key`: demo public key only.
- `payment-key`: testnet payment public key (enrolled November 27 at credential 0/key 1 of `39mPWD5…ZrgVi8`).
- `pay <sender> <sponsor> <recipient> <microCCD> <nonce> <expiry>`: account addresses as 64 lowercase hex (raw 32 bytes), decimals without leading zeros. The device rejects any sender other than the hard-coded enrolled account, amounts of 0 or above 1 CCD, a nonce not above the last signed nonce (persisted in NVS `boop-pay-state` before signing), self-references, recipients outside the on-device payee allowlist (`BOOP_ERROR payee_not_allowed`; currently one entry, `4U4g…YNMj` labelled "Boop demo API") and malformed input. It also rejects a nonce more than 16 above the last signed nonce (`BOOP_ERROR nonce_window`). It rebuilds the V1 sponsored simple-transfer header and payload itself (energy 635 computed on-device), hashes it with the version-1 prefix, shows the nonce, amount, the payee's allowlist label (not a truncated address), `Fee 0 CCD, sponsored` and a digest code on the OLED, and emits `BOOP_PAY_PENDING <digest> <recipient> <sponsor>`. A request must be on screen for 2 seconds before a release can arm approval (applies to demo and payment requests; cancel plus a new request restarts the timer). After that release and a fresh press within 60 seconds it loads the seed, signs the digest and emits `BOOP_PAYSIG <digest> <signature>`, and the screen then reads `Approved. Sending`. `cancel` with nothing pending replies `BOOP_STATUS Idle` and leaves the screen unchanged. After settlement the host may send `pay-result <digest> paid <txhash>` or `pay-result <digest> failed`; it is accepted once, only for the payment just signed, and the screen shows `PAID nonce N` / `Done. Tx <8 hex>` (or `NOT PAID` / `Settlement failed`) with the line `Reported by host`. The device cannot read the chain, so this is display only and never changes what it will sign. At rest the screen shows a `BOOP / TESTNET` waiting screen. The device has no clock, so expiry is enforced by the chain and facilitator, not the device. No-press checks: `scripts/hardware-pay-cases.ts` + `scripts/hardware-pay-check.py`.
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
