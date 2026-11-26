# Boop prototype hardware

User-confirmed inventory, November 24, 2026. Prices are supplied by the user, not live quotes.

| Quantity | Part | Specification | Price |
| --- | --- | --- | --- |
| 1 | ESP32-S3 development board | N16R8, 16 MB flash, 8 MB PSRAM, soldered headers | ₹599 |
| 1 | INMP441 microphone | Digital I2S MEMS, 3.3 V | ₹185 |
| 1 | MAX98357A amplifier | I2S Class-D module | ₹194 |
| 1 | Speaker | 4 Ω, 3 W | ₹149 |
| 1 | OLED | 1.3 inch, 128×64, I2C; SH1106 or SSD1306 unresolved | ₹250 |
| | Listed parts total | Excludes cable, breadboard, jumpers and button | ₹1,377 |

User reconfirmed the listed ESP32-S3 N16R8 and all parts are physically available, including tactile buttons and jumper wires. Proceed using this specification; no further board photo is required to begin. USB port and actual wiring still need physical verification.

## Bring-up configuration decisions

- Target chip family: ESP32-S3. Configure and verify 16 MB flash and 8 MB PSRAM against actual module marking and boot diagnostics before depending on them.
- Display driver: explicit SH1106/SSD1306 selection, no assumption based on panel size. An I2C address scan alone does not identify the controller.
- Display address: discover during bring-up, not assumed from the listing.
- Button: physical input remains the approval/veto mechanism.
- Speaker: use MAX98357A I2S output; do not drive the speaker from a GPIO.
- Microphone: inventoried but disabled in the initial MVP; voice remains deferred.

## Firmware signal allocation

The bring-up firmware uses the following GPIO numbers. Match printed pin labels, not header position numbers. No firmware has been flashed; physical validation remains pending.

| Peripheral signal | Proposed ESP32-S3 GPIO |
| --- | --- |
| OLED SDA | 8 |
| OLED SCL | 9 |
| External button to GND, internal pull-up | 4 |
| MAX98357A BCLK | 5 |
| MAX98357A LRC/WS | 6 |
| MAX98357A DIN | 7 |
| INMP441 SCK, reserved for later | 15 |
| INMP441 WS, reserved for later | 16 |
| INMP441 SD, reserved for later | 17 |

Reserve native USB GPIO19/20 and avoid memory-connected GPIO35–37 on octal-memory variants. Keep strapping pins and board-specific LEDs out of the initial peripheral allocation. The user has confirmed the board specification; do not repeat the board identification request.

OLED and microphone use 3.3 V only after verifying module pin labels; keep all ESP32 signal levels at 3.3 V. The MAX98357A supports a 4 Ω speaker and can use a suitable 5 V supply; board power routing/current budget must be checked before using a header as amplifier power. Start audio tests at low volume. Connect speaker leads across amplifier speaker +/−, never one lead to ground. All logic modules share signal ground. Do not connect multiple board power sources without checking the board design.

## Next physical steps

1. Use the confirmed board and tactile button. Select the OLED build profile explicitly: SH1106 first, SSD1306 as the alternative if needed. Address discovery does not distinguish controllers.
2. Connect only the ESP32-S3 to the Mac with a data-capable USB cable; identify which USB connector is used and the serial device.
3. Confirm the proposed pin map against the actual board, then connect and test OLED and button first with power disconnected while wiring.
4. Add amplifier and speaker after display/button testing. Leave microphone disconnected for the first milestone.

## References

- [Espressif ESP32-S3-DevKitC-1 reference](https://documentation.espressif.com/api/resource/path/docs/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide.html) — reference design only; not proof that the user's board is this exact revision.
- [MAX98357A manufacturer specifications](https://www.analog.com/en/products/MAX98357A.html).
- [Adafruit MAX98357A module pinouts](https://learn.adafruit.com/adafruit-max98357-i2s-class-d-mono-amp/pinouts) — check the user's module labels against its own layout.
