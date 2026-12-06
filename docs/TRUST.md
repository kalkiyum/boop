# What Boop does and does not protect (testnet prototype)

This lists what each part has to be trusted for, as built on December 4, 2026.
"Proven" means live evidence in `docs/evidence/` or `firmware/diagnostics/`.

## What the device enforces by itself

The ESP32 rebuilds every owner payment from its fields and signs only what it
built. For each payment it checks that:
- the sender is the enrolled owner account;
- the agent is in the active bundle and the payment uses that bundle's epoch;
- the payee is in the agent's list and the amount is within the per-payment limit;
- the agent's daily cap and the fleet-wide budget still have room;
- the nonce is in the allowed window and the expiry falls inside the bundle.

It approves only by countdown or hold, as set by the bundle. It stores one record
per request, so the same request can never get a second, different signature. A
reboot or a lost link cancels a waiting request. Proven: `2026-12-04-bundle-v3-*`,
`2026-12-04-caps-and-reboot.txt`, `2026-12-04-m4-device-spending.json`.

## What it has to trust

| Part | Trusted for | If it lies or fails |
| --- | --- | --- |
| Host / supervisor | Delivering requests; chain time for the link check; reporting results to the OLED | It can withhold or delay requests (denial of service) and invent new request ids. It cannot exceed the caps, change a payee or amount, or approve anything. A countdown still needs the owner not to veto, and after a veto the next payment needs a hold. "Paid" on the OLED is reported by the host. |
| Wi-Fi link | Carrying the same lines as USB | The board talks only to a host that proves the pairing key; every line is sequence-numbered and HMAC-tagged, so nobody else on the network can send or replay a command. Lines are not encrypted: payment details are public on chain anyway. Host beacons are signed with the pairing key and name the sender's address, so a copied or forged beacon is ignored. Anyone on the network can still block the link (jamming, deauthentication, dropping packets): payments then stop, they are not sent elsewhere. The pairing key sits in the board's unencrypted flash and in `~/boop-secrets/` on the laptop; with it, an attacker is a host and the row above applies. Wi-Fi settings change only over USB, or from the board's setup hotspot with a hold on the board. With a fixed supervisor address (`wifi-host`) the same rules hold over the internet: the pairing key, not the address, decides who can talk to the board. |
| Setup hotspot | Proposing a Wi-Fi network | Open only when no network is saved, after a 3 s hold at power-on, on a USB command, or from the wired status page, and for 10 minutes at most: a tap on the board or Stop setup on the hotspot page closes it and returns to the saved network (anyone on the hotspot can do that; it only undoes setup). WPA2 with a 12-character (60-bit) password shown only on the OLED. A proposal is saved only after a hold; the page and the OLED show the same 4-digit code and the board shows the full network name, so a proposal sent by someone else is visible. A wrong network would only cut the board off (payments stop); it cannot make the board sign. |
| Board status page (http://boop.local) | Showing the board's state; drafting changes | Read-only unless the board is wired to a computer on its native USB port. Wired, any page on the network can draft a renewal (agents, payees, limits) or ask to show or delete a wallet key, but each waits for a hold on the board, which shows what it will do. Anyone on the network can read the permission, budgets, agent wallets and recent decisions (public on chain anyway). Changes need a JSON body and the board's own Origin; requests naming another host are refused (no DNS rebinding). Plain HTTP: whoever is on the network can read what the page shows, including a revealed key. Balances come from Concordium's public wallet-proxy, read by the browser, for display only. The web server runs on the chip that holds the keys: a bug in it is a bug in the device. |
| Agent wallet keys on the board | Handing a capped agent wallet's key to its agent | Imported (wired) from a Concordium Wallet export and saved only after a hold on the board, which shows the name, the full address and the asking page's code (so another device on the network cannot plant a key the owner might then fund); up to 6, stored unencrypted in NVS next to the device key. The owner account's key is refused. The board never signs with them. Showing a key needs a hold on the board after a 4-digit code that only the asking page shows (the status data does not carry it); the key is given once, to the page holding the request's random token, within a minute, while still wired, and travels in plain HTTP, as does an imported key on its way in (a USB-only path would need a laptop tool; this page is meant to need only a browser). Wired is a property of the board, not of the request: any device on the network can ask while it is wired, which is why every key action needs the hold and code. Anyone with the board can read them. Keep only capped testnet funds in these wallets. |
| Board chain watch (wallet-proxy over HTTPS) | What the OLED and status page say happened on chain | The explorer is trusted, with no proofs: it could hide or invent a transaction, so an alert can be missed or false. It never affects signing. An owner transaction is shown as "Boop signed" when the board approved a payment with that nonce; one signed elsewhere with a nonce the board also approved would be mislabelled. Vault messages count as the board's only once the node accepted the submission; a nonce the board reserved but never got onto the chain is released, so another transaction there raises the alert. The watch sees nonces, not transaction hashes, so a transaction signed elsewhere that wins the race for the same nonce as an accepted board submission would still be mislabelled (the same limit as payments and renewals). The board's clock for the permission countdown comes from the explorer's Date header, for display only. |
| Dashboard and relay | Starting demo steps | Steps run as separate scripts with their own keys; the supervisor still holds none. Only this dashboard can start them (exact Origin plus a custom header). Scripts borrow the board over a Unix socket only this user can open. Anything running as this user is already a host in the sense above. |
| Concordium node (one gRPC endpoint, TLS, genesis pinned) | Balances, nonces, finalization, commitments, badges | A lying node could make the host, seller or agent believe a payment settled or a badge is valid. It cannot forge a device signature. This is not a light client. |
| Firmware and flash | Everything above | NVS is not encrypted, and secure boot and flash encryption are off. Anyone with the board can read the keys or flash other firmware. Never fund it beyond testnet. |
| Owner account keys | Device custody | The device key is one of two keys on a 1-of-2 account. The wallet key can still spend without the device. |
| Vault contract `<13267,0>` (M11, testnet) | Holding agent money and enforcing the day's permission on chain | The chain enforces it, not a seller: an agent paying from the vault cannot exceed its auto cap, its day share or the total budget, cannot pay an unlisted payee, and cannot pay at all without a current board-signed permission or while paused. The board key is read from the owner account on chain at each check (credential 0, key 1), so removing that key from the account disables activation and admin. Only the board's signature pauses, resumes or recalls; recall sends everything to the owner account. An activation is the board's global daily permission and is not bound to one vault address (accepted: whoever submits it can only make that permission effective, and epochs only go up). Admin messages are bound to this vault and expire within 10 minutes; their nonces only go up. The seller pays the fee for vault payments and refuses ones that could fail on chain at its cost (stale nonce, too little energy). Not audited; testnet only. Money left in an agent's own wallet is outside the vault's control. |
| Agent wallets (pre-funded) | Small payments | A wallet holds up to its cap (0.1 CCD). A rogue agent can send that to anyone; only cooperating sellers check Boop. The funds stay in the wallet after the lease ends. |
| Sellers | Checking permission, badge and payment | A seller that skips the checks takes the wallet's funds anyway. For wallet payments the chain does not enforce the permission; for vault payments it does. |
| Audit anchors | Showing what the supervisor recorded, and by when | They cannot show that nothing was left out. Requests refused before being stored, and wallet payments, are not in the log. |
| Network binding | Payments are built for testnet | A Concordium transaction signature does not commit to the network. The device does not know the network; the supervisor and the seller refuse other networks. The owner account exists only on testnet. |
| Asset | CCD only | The device builds only CCD transfers. Tokens are refused at the host (`unsupported_requirement`). |

## Known limits

- A Wi-Fi host that stops reading can stall the board's loop for up to about 10 s while it writes. Nothing is signed meanwhile, and the request's link heartbeat expires.
- 32 request records per epoch, also used by cancelled and refused-after-display requests.
- A button that fails after the last press still allows the remaining countdowns, at most three.
- The supervisor cannot identify a payment whose hash nobody reports. It stays `unknown` and counted.
- The main account is sponsor, publisher, payee and seller in the demo.
- The agent wallet key was pasted in a chat. Keep only capped test funds there.
- The chain watch reads every 12 s, up to four agent wallets and the owner account; at most 32 missed owner nonces are listed after time away. What it saw is kept in RAM (last 8) and lost on restart; its read positions are kept in flash.
- While the setup hotspot is open the board is not on your network: no chain watch and no Wi-Fi link to the supervisor.
