# Video plan (at most 3 minutes)

Film the OLED and button close up, with the dashboard on screen beside them.
Run everything once beforehand: the bundle lasts 24 hours and epochs only go up.

| Time | Shot | Say |
| --- | --- | --- |
| 0:00–0:20 | Board, then the dashboard | AI agents can now pay for things. Boop is the owner's hardware brake. |
| 0:20–0:50 | `bundle:activate`; OLED pages; hold | Once a day the owner reads each agent's limits on the device and holds the button. The device signs; a commitment goes on chain. |
| 0:50–1:10 | `agent:buy … testnet-report` | Small payments come from the agent's own capped wallet. The device is not involved. |
| 1:10–1:40 | `chain-parameters`; countdown; tap = VETOED; again untouched = Paid | Medium payments get 15 seconds. Any touch stops it. |
| 1:40–2:05 | `validator-list`; hold | Large payments need a deliberate hold. A tap declines. |
| 2:05–2:35 | `npm run attack -- agent`, then `host` | A malicious agent or a hacked laptop tries 23 tricks. The board refuses all of them; the owner account does not move. |
| 2:35–2:55 | Dashboard audit log; explorer anchor | Every decision is logged and anchored on Concordium. |
| 2:55–3:00 | Board | Testnet prototype. Limits are in docs/TRUST.md. |
