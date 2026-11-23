# Boop firmware bring-up

Hardware is available: ESP32-S3 N16R8, 128×64 I2C OLED, button, MAX98357A amplifier, 4 Ω 3 W speaker and INMP441 microphone. Firmware has not been implemented or flashed. See `HARDWARE.md` for inventory, proposed signal allocation, remaining identification checks and electrical requirements.

Before selecting a board target or wiring pins, record the exact ESP32 model, OLED controller/resolution/bus/address, speaker amplifier or buzzer type, supply voltage, button wiring and USB serial port. A passive speaker must not be treated as a GPIO buzzer without checking its driver requirements.

Bring-up sequence:

1. Identify board and serial port; build and flash the matching minimal firmware.
2. Display Boop and a sample amount/payee; debounce button input.
3. Generate a signing key on-device and return only its public key.
4. Sign a fixed permission test vector on physical confirmation and verify on host.
5. Add transaction parsing, persistent budgets/request IDs and payment approval states.
6. Add speaker alerts and Wi-Fi once the USB path is reliable.

Never assume pin assignments, export the device private key, or enable irreversible secure-boot settings as part of initial bring-up. A host simulator is useful for protocol work but must be labeled as software, never hardware custody.
