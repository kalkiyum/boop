# Boop firmware bring-up

Target: confirmed ESP32-S3 N16R8 (16 MB flash, 8 MB PSRAM). Tactile buttons and jumper wires are available. This firmware displays a fixed test payment, counts debounced button presses and reports memory/I2C diagnostics. It does not sign, approve or send payments. Amplifier and microphone are not enabled.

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

Connect a data-capable USB cable to the board's native USB connector (often labeled USB/OTG). This build enables native USB CDC. Diagnostics now print on the USB-to-UART connector too; native USB receives them when connected. Either connector can be used for monitoring.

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
- OLED shows BOOP, a 0.05 CCD demo payment, and “No payment or signing”.
- Each tactile button press increments the OLED and serial counter once.
- Holding the button does not repeat; a button held at boot must first be released.
- Without OLED, firmware still reports button activity instead of hanging.
- Record the working display profile, serial port and actual results in `BUILD_LOG.md`.

Until these checks run on the device, M1 hardware bring-up is unverified. Device key generation and physically approved signing are the next firmware increment. Do not enable secure-boot eFuses or export private keys during bring-up.

## Upstream references

- [PlatformIO ESP32-S3 board configuration](https://docs.platformio.org/en/latest/boards/espressif32/esp32-s3-devkitc-1.html)
- [U8g2 display constructors](https://github.com/olikraus/u8g2/wiki/u8g2setupcpp)

## Bus diagnostics

Startup samples GPIO8/9 with internal pull-ups and probes non-reserved I2C addresses at 100 kHz and 10 kHz, with normal and reversed SDA/SCL assignments. It restores SDA=8/SCL=9 afterward. Send `d` through either serial port to repeat; reset after correcting wiring to initialize the display. This briefly pauses button handling; it is bring-up firmware only. No other pins are probed or driven.

A high pin reading cannot prove jumper continuity or OLED supply voltage. An address ACK establishes communication at that moment, not visible panel operation. No device ACK is different from a display-driver mismatch.

The scanner releases Wire before U8g2 initialization: U8g2 configures GPIOs before calling Wire.begin, so leaving the previous bus initialized prevented correct pin routing in the tested setup. The November 25 capture in `diagnostics/2026-11-25-oled.txt` shows address 0x3C, completed initialization and live heartbeats after this fix. Visual confirmation remains required.
