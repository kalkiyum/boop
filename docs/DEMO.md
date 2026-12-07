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

The repository's `config/testnet.json` and source constants point at the reference deployment's accounts. To use your own:

1. Owner account: a throwaway testnet account. Add the device's payment key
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

## 4. The live demo (one command)

```sh
npm run demo:live            # device on USB (auto-detected), Wi-Fi too if paired
npm run demo:live -- wifi    # Wi-Fi only
```

It starts the paid data service and the supervisor and opens the dashboard at
http://127.0.0.1:4021. Ctrl-C stops both.

- **Setup tab:** a checklist read live from the device and the chain: device
  connected (USB / Wi-Fi), device key on the owner account, Wi-Fi pairing, the
  device's own chain watch, agent
  identity (CIS-8004 badge and Agent Card), daily permission, agent wallet
  balance, seller running. Steps that can run from the page have a button.
- **Live demo tab:** numbered steps, each a button. The right side shows what the
  device is asking (countdown, hold, permission review), what the device itself
  saw on chain, the step's output, and the result with an explorer link.

| Step | Device | Chain |
| --- | --- | --- |
| Sign today's permission | Pages through every limit; hold | RegisterData commitment |
| Fund the agent wallet | Hold | Owner → agent wallet |
| Buy 0.05 CCD report | Not asked | Agent wallet → seller |
| Buy 0.1 CCD parameters | 15 s countdown; tap vetoes | Owner → seller, or nothing |
| Buy 0.3 CCD validators | Hold approves; tap declines | Owner → seller, or nothing |
| Attack: malicious agent | Never asked | Nothing moves |
| Attack: hacked laptop | Refuses every command | Nothing moves |
| Anchor the audit log | — | RegisterData |

Unplug the device and click a 0.1 or 0.3 purchase: it is refused, never queued.
After a boot, a veto or a decline, the next countdown-sized payment needs a
hold; tap the button once while idle to allow countdowns again.

## 5. Wi-Fi: the device on its own (optional)

On Wi-Fi the device does two things:

- **Watches the chain itself.** Every 12 s it reads each agent wallet and the
  owner account from Concordium's public wallet-proxy (HTTPS, Amazon roots
  pinned). Each agent payment shows on the OLED ("researcher paid 0.05 / To:
  Boop demo API"). The screen turns red for an owner-account transaction the
  device did not sign (the account's other key was used) and for an agent paying
  outside its list or above its own cap. After time off it shows "While you
  were away: N payments, M flagged". The idle screen counts down to the end of
  the daily permission ("Epoch 5 ends 3h12m", then "EXPIRED / Renew"). This
  works with the laptop off.
- **Takes payment requests from the supervisor** over Wi-Fi instead of USB.

**Give it Wi-Fi from your phone.** With no Wi-Fi saved (or the button held for
3 s at power-on, or `wifi-setup` over USB) the device opens a hotspot
`Boop-Setup-XXXX` for 10 minutes. The OLED shows its password.

1. Join it; the setup page opens (or go to `192.168.4.1`).
2. Pick your network, type its password, tap *Send to the device*. The page shows
   a 4-digit code.
3. The device shows `CHANGE WIFI? code NNNN`, the full network name and whether
   it was seen nearby. If the code matches, hold the button 1.5 s; a tap says no.
4. Back on your Wi-Fi, open **http://boop.local** (or the device's IP): the
   device's own page (permission and when it ends, budgets, agents, what it saw
   on chain, its decisions). Over Wi-Fi it only shows.

**Manage agents from the device's page** (device plugged into a computer on its
USB port, not COM; the chip at the top says "Wired · editing on"):

- Agents → Add wallet: in Concordium Wallet (testnet) add an account for the
  agent, export its key, choose the file. The device keeps the key.
- Agents → New agent / Edit / Remove, payees, daily budget: changes collect in
  a draft. "Review and send" lists them; the device pages through the new
  permission and signs after a hold, then publishes the commitment itself.
- Show key: the page and the device show the same 4-digit code; hold, and the
  key appears for a minute (Copy key, Download .signkey) to give to the agent.
- A new agent also needs its identity badge from the laptop
  (`npm run agent:register`), or sellers refuse it.

**Pair this laptop** (for payment requests over Wi-Fi), with the device on USB:

```sh
npm run wifi:pair -- supervisor --key-only     # or auto / a port with nothing else running
```

This keeps the device's network and gives it a random pairing key; the laptop
keeps the key in `~/boop-secrets/wifi-pair.key`. Alternatively
`npm run wifi:pair -- supervisor "Your Wi-Fi name"` sets network and key in one
go (the password is asked without echo). The OLED's second line shows
`WiFi joining`, `online` (no laptop paired), `waiting` (no supervisor found) or
`linked`. Afterwards a power bank is enough; USB is used whenever both are up.
`npm run wifi:pair -- auto --clear` forgets everything. The laptop and device
must be on the same network, and it must let devices reach each other (guest
networks often do not); macOS may ask to allow incoming connections for node.

**A supervisor elsewhere.** `npm run wifi:pair -- auto --host NAME PORT` makes
the device connect to a supervisor at a fixed address (an always-on machine or a
server running `npm run supervisor -- wifi` with the same pairing key, port
4022 reachable) instead of looking for one on its own network.
`--host -` goes back to finding it by beacon.

## 6. Commands without the dashboard

Each script takes `supervisor` (borrow the device from the running supervisor,
over USB or Wi-Fi) or a port (supervisor stopped):

```sh
npm run bundle:activate -- supervisor policies/demo-epoch-5.json
npm run agent:topup -- supervisor docs/evidence/DATE-bundle-epoch-5.json researcher
npm run agent:buy -- BUNDLE researcher chain-parameters
npm run attack -- agent BUNDLE
npm run attack -- host supervisor BUNDLE
npm run audit:anchor && npm run audit:verify
```

The dashboard writes each new permission to `.boop-state/policies/epoch-N.json`,
one above the highest epoch the device or laptop has seen.

## 7. The vault: agents pay from a contract the device controls

The vault `<13267,0>` holds the agents' money on testnet. It pays only within
today's device-signed permission, and only the device can pause, resume or
recall it. With the device wired and today's permission renewed from its page:

```sh
npm run vault -- status                                       # balance, paused, permission
npm run vault -- deposit 1 --submit                           # owner key A adds 1 CCD
npm run vault -- activate http://boop.local/bundle.json       # dry run: does the vault accept it?
npm run vault -- activate http://boop.local/bundle.json --submit  # only for a laptop-published permission
```

The device activates each renewal it publishes in the vault by itself
(the Vault card shows "Permission in the vault: epoch N"); the command above is
only needed for a permission the laptop published, or to check.

Set `"payFrom": "vault"` for the agent in `config/testnet.json`, start the
seller, then `npm run agent:buy -- BUNDLE researcher chain-parameters`: the
payment comes from the vault and the agent's own wallet does not change.

To stop the agents: hold the device's button for 3 seconds on its idle screen,
or press Pause agents on its page, then hold to confirm. The device sends the
pause from the owner account; the next `agent:buy` is refused by the vault
(`paused`). Hold 3 seconds again (or Resume on the wired page) to resume.
Recall all to owner (wired page) sends the whole vault balance back to the
owner account and leaves it paused.

## 8. A shop nobody listed

An agent can meet a shop whose account is not in its "May pay" list. It does
not pay alone: the device shows "NEW PAYEE", the amount and the full address,
and pays from the owner account only after a hold (a tap refuses). With the
supervisor running:

```sh
npm run seller -- --shop ACCOUNT_NOT_IN_THE_LIST              # second shop on port 4030
npm run agent:buy -- BUNDLE researcher http://127.0.0.1:4030/report
```

Compare the address on the device with the shop's before holding: the device
cannot know whom an address belongs to.
