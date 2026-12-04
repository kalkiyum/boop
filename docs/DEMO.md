# Running the Boop demo

Concordium testnet only. Times are for a prepared machine.

## 1. Hardware (15 minutes)

ESP32-S3 N16R8, a 128×64 I2C OLED (SH1106 or SSD1306) and one tactile button.
Wiring is in `firmware/README.md`: OLED SDA→GPIO8, SCL→GPIO9, 3V3 and GND;
button between GPIO4 and GND. Solder or seat the OLED wires firmly: loose
SDA/SCL caused most bring-up failures here.

```sh
python3 -m venv .venv && .venv/bin/python -m pip install platformio==6.1.18
.venv/bin/pio run -d firmware -e boop-sh1106 -t upload --upload-port /dev/cu.YOUR_PORT
```

Use `boop-ssd1306` if the screen stays blank or shifted.

## 2. Software (5 minutes)

Node 22: `npm ci && npm run check && npm test && npm run demo`. The demo runs
without hardware or network access.

## 3. Your own testnet identities (once, about an hour)

This repository is set up for the author's board and accounts. To use your own:

1. Owner account: a throwaway testnet account. Add the board's payment key
   (`payment-key` over serial) as a second key on it; see
   `docs/DEVICE_ENROLLMENT.md` and `npm run enroll:device`. Put the account and
   key in `OWNER_ACCOUNT` and `DEVICE_KEY` in
   `packages/concordium/src/bundle-file.ts`.
2. Sponsor/publisher account: put its address in `config/testnet.json`
   (`sponsor`, `payTo`) and in `PUBLISHER` in `scripts/bundle-activate.ts`. Save its
   key as `~/boop-secrets/B.signkey`.
3. Agent: mint a CIS-8004 badge and bind a wallet with `npm run agent:register`
   (see `docs/INTEGRATIONS.md`). Save the wallet key as `~/boop-secrets/W.signkey`
   and set `config/testnet.json` → `agents`.

Keys only ever live in `~/boop-secrets/` and are read by the one process that
needs each key. The supervisor holds none.

## 4. The demo run

```sh
# Daily permission: the OLED pages through every limit; hold 1.5 s to sign.
npm run bundle:activate -- /dev/cu.YOUR_PORT policies/demo-epoch-5.json

npm run agent:topup -- /dev/cu.YOUR_PORT docs/evidence/DATE-bundle-epoch-5.json researcher  # hold; before the supervisor starts
npm run seller                                                                # terminal 2
npm run supervisor -- /dev/cu.YOUR_PORT docs/evidence/DATE-bundle-epoch-5.json # terminal 3, then open http://127.0.0.1:4021

npm run agent:buy -- BUNDLE researcher testnet-report    # 0.05: agent wallet, no device
npm run agent:buy -- BUNDLE researcher chain-parameters  # 0.1: countdown; leave it, or tap to veto
npm run agent:buy -- BUNDLE researcher validator-list    # 0.3: hold to approve, tap to decline
npm run attack -- agent BUNDLE                           # 10 malicious-agent attacks, all refused
npm run audit:anchor && npm run audit:verify
```

To show a compromised host, stop the supervisor and run
`npm run attack -- host /dev/cu.YOUR_PORT BUNDLE` (13 attacks refused by the board).

Copy `policies/demo-epoch-4.json` to a new epoch number before activating; epochs
must increase. Tap the button once while idle before a countdown payment: after a
boot, a veto or a decline, countdown-sized payments need a hold.
