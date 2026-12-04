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
| Concordium node (one gRPC endpoint, TLS, genesis pinned) | Balances, nonces, finalization, commitments, badges | A lying node could make the host, seller or agent believe a payment settled or a badge is valid. It cannot forge a device signature. This is not a light client. |
| Firmware and flash | Everything above | NVS is not encrypted, and secure boot and flash encryption are off. Anyone with the board can read the keys or flash other firmware. Never fund it beyond testnet. |
| Owner account keys | Device custody | The device key is one of two keys on a 1-of-2 account. The wallet key can still spend without the device. |
| Agent wallets (pre-funded) | Small payments | A wallet holds up to its cap (0.1 CCD). A rogue agent can send that to anyone; only cooperating sellers check Boop. The funds stay in the wallet after the lease ends. |
| Sellers | Checking permission, badge and payment | A seller that skips the checks takes the wallet's funds anyway. The chain does not enforce the permission. |
| Audit anchors | Showing what the supervisor recorded, and by when | They cannot show that nothing was left out. Requests refused before being stored, and wallet payments, are not in the log. |
| Network binding | Payments are built for testnet | A Concordium transaction signature does not commit to the network. The device does not know the network; the supervisor and the seller refuse other networks. The owner account exists only on testnet. |
| Asset | CCD only | The device builds only CCD transfers. Tokens are refused at the host (`unsupported_requirement`). |

## Known limits

- 32 request records per epoch, also used by cancelled and refused-after-display requests.
- A button that fails after the last press still allows the remaining countdowns, at most three.
- The supervisor cannot identify a payment whose hash nobody reports. It stays `unknown` and counted.
- The main account is sponsor, publisher, payee and seller in the demo.
- The agent wallet key was pasted in a chat. Keep only capped test funds there.
