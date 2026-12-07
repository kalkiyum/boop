# Boop hardware

## Parts

| Qty | Part | Specification | Approx. price |
| --- | --- | --- | --- |
| 1 | ESP32-S3 development board | N16R8: 16 MB flash, 8 MB PSRAM, two USB-C ports (UART and native USB) | ₹600 / $7 |
| 1 | OLED display | 1.3", 128×64, I2C, SH1106 or SSD1306 controller | ₹250 / $3 |
| 1 | Tactile push button | Momentary, normally open | ₹10 |
| — | Jumper wires, breadboard or perfboard, USB-C data cable | | ₹100 |

Optional, not used by the current firmware: MAX98357A I2S amplifier with a 4 Ω 3 W speaker (pins reserved for alerts), INMP441 I2S microphone.

## Pin map

| Signal | ESP32-S3 GPIO |
| --- | --- |
| OLED SDA | 8 |
| OLED SCL | 9 |
| Button (to GND, internal pull-up) | 4 |
| MAX98357A BCLK / LRC / DIN (reserved) | 5 / 6 / 7 |
| INMP441 SCK / WS / SD (reserved) | 15 / 16 / 17 |

Native USB uses GPIO19/20; GPIO35–37 are used by the octal memory on N16R8 modules. Keep both free.

## Notes

- Power the OLED from 3V3, not 5 V. All signal levels are 3.3 V.
- Seat or solder the OLED wires firmly. A loose or swapped SDA/SCL wire is the most common cause of a blank screen; the boot log reports which pin order answered.
- The I2C address (0x3C or 0x3D) does not tell SH1106 from SSD1306. Pick the firmware profile by what the screen shows.
- Any 5 V USB supply or power bank runs the device once it has Wi-Fi; a computer is needed only to flash it or to edit from the device page.

## References

- [Espressif ESP32-S3-DevKitC-1 user guide](https://documentation.espressif.com/api/resource/path/docs/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide.html)
- [U8g2 display library](https://github.com/olikraus/u8g2/wiki/u8g2setupcpp)
