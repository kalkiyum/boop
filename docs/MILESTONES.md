# Boop seven day build milestones

Sprint: November 24–30, 2026. Checkpoint submitted. Hardware available. Plan assumes one builder and prioritizes a working device-to-payment loop over presentation.

## M1 Foundation and integration proof — Day 1 — Complete (November 27)

- [x] Establish Boop naming and local project structure.
- [x] Define permission model and pure payment classification.
- [x] Add deterministic signing bytes and software signature tampering tests.
- [x] Add type checking, local demo, and CI configuration.
- [x] Record ESP32-S3 N16R8, MAX98357A, 4 Ω 3 W speaker, INMP441 and 128×64 I2C OLED inventory.
- [x] User reconfirmed ESP32-S3 N16R8, tactile buttons and jumper wires; proceed with this board.
- [x] Implement OLED/button bring-up firmware with selectable display drivers.
- [x] Upload SH1106 firmware to ESP32-S3. Esptool verified the written segments on November 25.
- [x] Capture hardware memory/COM diagnostics and OLED 0x3C acknowledgment on GPIO8/9; initialization and first-frame call complete.
- [x] Verify visible OLED output with SH1106 profile — user confirmed screen works November 25.
- [x] Verify button counter increments once per press, holds do not repeat, and release/repress increments again — user confirmed November 25.
- [x] Verify a button held at boot requires release before counting. The user confirmed holding through reset until prompted to release. The November 27 serial trace for `70c3161f` shows zero presses with the challenge pending and one valid signature after the fresh press.
- [x] Display a demo request and read a physical button — hardware diagnostics and user confirmation.
- [x] Implement device-only test key generation/NVS storage, fixed demo signing with fresh physical approval, and host verifier.
- [x] Verify a captured ESP32 signature on the host, reject a changed challenge, and confirm public key survives reset; public proof retained November 25.
- [x] Confirm observed signing button events were user presses — user confirmed November 25.
- [x] Confirm matching OLED content before a deliberate signing press. For challenge `bbcd715f`, the user confirmed matching code, demo amount and recipient, and the host verified the resulting ESP32 signature.
- [x] Pass an untouched 60-second expiry test — physical serial capture November 25; no signature, same public key after reset.
- [x] Verify that a missing OLED blocks demo signing. On November 27 with SDA/SCL disconnected, all four bus scans found no ACK, `display_initialized=0`, and a fresh demo request returned `BOOP_ERROR unavailable` with no pending request or signature. Trace: `firmware/diagnostics/2026-11-27-oled-missing.txt`.
- [x] Pin SDK 12.0.3 and verify TLS testnet node access against the full genesis hash — live evidence November 25.
- [x] Confirm user-supplied testnet account exists and is funded — finalized lookup November 27: 20,000 test CCD, next nonce 1. Account control/device binding is not proved by this read.
- [x] Generate a separate testnet payment candidate on ESP32, export public key only, and verify reset persistence — November 27 evidence. Not enrolled; cannot sign payments.
- [x] Verify the installed browser extension connects to Boop and selects the expected testnet account. User supplied the live connection report on November 27.
- [x] Read finalized account signing keys and thresholds. The funded account has one wallet key at credential 0/key 0 and the ESP32 candidate is absent.
- [x] Enroll device payment key and prove finalized account key/threshold binding. Wallet 2.12.2 could not build the update, so the user-approved host tool added the ESP32 key at credential 0/key 1 (1-of-2 with wallet key 0) on throwaway account `39mPWD5…ZrgVi8`. Tx `ad987f1b…49f1` finalized successfully; independent finalized re-read at height 51333386 shows the key present. Evidence: `docs/evidence/2026-11-27-device-enrollment*.json`. Not exclusive device custody.
- [x] Confirm testnet registry deployment. At finalized height 51332536, CIS-8004 `<12802,0>` and CIS-8 `<12801,0>` matched Concordium's published module references and returned direct CIS-0 support. See `docs/evidence/2026-11-27-testnet-registry.json`.
- [x] Execute a real paid request and document settlement/signing requirements. x402 v2 exact/CCD via the official `@x402/concordium@2.32.0` facilitator run locally (sponsor = main account): local resource returned 402, ESP32 rebuilt the V1 sponsored transfer, showed 0.05 CCD/recipient/fee payer on the OLED and signed after a user press (credential 0/key 1); facilitator verified, sponsored and settled. Tx [`54db5685…aeea`](https://ccdexplorer.io/testnet/transaction/54db5685be0db5c866bc2df665b52b071d7de3b52696094d8c3a021202b0aeea) finalized at height 51333594: sender `39mPWD5…ZrgVi8`, 50,000 microCCD to `4U4g…YNMj`, energy 635, fee 5.095712 CCD paid by sponsor. Evidence: `docs/evidence/2026-11-27-x402-*.json`, `firmware/diagnostics/2026-11-27-x402-device-approval.txt`, `firmware/diagnostics/2026-11-27-pay-negative.txt`.

Exit: OLED/button work, host verifies a hardware signature, and a real testnet payment has an explorer link. A software signature alone does not satisfy this milestone.

## M2 Daily permission bundle — Day 2 — Complete (December 2, PR #3)

- [x] Bind the device public key to the verified owner. The device key is enrolled on the owner's identity-backed account (credential 0, key 1); the device signs bundles as Concordium account messages for that account, so sellers verify them against the owner's finalized on-chain keys (`deviceKeyIndex` + `verifyMessageSignature`).
- [x] Build Merkle tree/proofs over canonical permission leaves, reject duplicate agents (`packages/protocol/src/bundle.ts`; golden vector recomputed in Python; device rejects `bundle_duplicate_agent`/`bundle_order`).
- [x] Sign versioned bundle envelope: domain, network (genesis hash), owner account, device key, root, issue/expiry, epoch and total budget (175 bytes, signed only after a press).
- [x] Device validates entries against root and displays aggregate budget and changed limits before confirmation. The device parses and hashes every leaf itself (`bundle_root_mismatch` on a modified entry), then pages through budget (with previous value), UTC expiry, each agent's New/Changed/Unchanged limits and each payee's full Base58 address; a press counts only after every page was shown.
- [x] Persist active epoch and reject old bundles after renewal/restart (NVS; `bundle_superseded` after renewal and after an esptool hard reset).
- [x] Publish bundle commitment on testnet and verify signatures/proofs at seller (RegisterData `BOOP1|epoch|envelope hash`; x402 resource checks commitment, signature, proof, expiry, epoch and payment scope before settlement).

Exit: physical confirmation activates a bundle; modified proof, expired lease and superseded bundle are rejected. Never let the host supply an unchecked summary beside an opaque root.

Evidence (December 2): epoch 1 activated by press (commitment `ed028e28…`), x402 payment by agent `researcher` under it settled (`ceb99e6e…`, height 51549160, seller checks `ok`), epoch 2 renewal by press (commitment `bf341ec3…`). `docs/evidence/2026-12-02-bundle-epoch-{1,2}.json`, `-bundle-seller-check.json` (9/9 seller cases: superseded, modified proof/leaf, expired, wrong signature rejected), `-x402-bundle-*.json`; `firmware/diagnostics/2026-12-02-bundle-{pre,active,live}.txt` (42/42 and 49/49 no-press device cases, restart persistence). Limits: lease expiry on device is enforced through transaction expiry (no device clock) and the displayed date; a renewal starts a fresh spend counter (each bundle is its own budget, confirmed by press); the chain does not enforce which bundle is current, the seller tracks the highest epoch seen; device custody is still 1-of-2 with the owner's wallet key.

## M3 One real purchase — Day 3 — Complete (December 2)

- [x] Connect an existing agent to one paid data/API service. Headless Claude Code, with only the Boop MCP tools, bought the live testnet report: tx `26d1f201…`, 0.05 CCD, finalized at height 51574977 (`docs/evidence/2026-12-02-agent-claude-runs.json`).
- [x] Register agent identities and verify Agent Card integrity. CIS-8004 agent #1632 (owner A, wallet `4jZQFt…K4wC`), card URL and hash anchored; live seller-side check ok, and a tampered card, wrong owner, wrong wallet and another agent's token are refused. Evidence: `docs/evidence/2026-12-02-agent-{mint,card-anchor,wallet-binding,identity-bound}.json`, `-agent-card-check.txt`.
- [x] Validate permissions before sending payment. Live: wrong payee and over-cap price refused before signing (no payment reached the hostile seller), daily cap refused; the seller independently refuses a hostile agent (wrong payee, over cap, modified leaf, no permission). `docs/evidence/2026-12-02-agent-refusals-active.json`.
- [x] Implement x402 request, settlement verification and service delivery. Both payments checked by the agent against finalized chain state, including the request memo. The first live payment hit a transaction-hash bug and was delivered later without paying again (`-agent-purchase-{d7d367e1,26d1f201}-check.json`).
- [x] Top up each unattended wallet to a balance cap, never blindly add a full allowance. Live: 20,000 CCD balance planned 0; 0 balance got exactly the 0.1 CCD cap after a device press (tx `58d54932…`); a repeat planned 0. `docs/evidence/2026-12-02-agent-topup*.json`. A partial top-up is covered by unit tests only.
- [x] Persist funding idempotency and account for fees and pending transfers. Record is written before the device can sign and before submission, reconciled against the chain on each run; fees are sponsor-paid. Pending and lost-response cases are covered by unit tests; the live lost-result case happened on the purchase side (`d7d367e1…`, no double payment).

Progress (December 2, branch `m3-real-purchase`): code and tests for every item exist (bundle v2, badge and card verifier, seller, agent client, MCP server, top-up, registration tool), and items are ticked only with live evidence. M3 firmware is flashed and passes 60/60 no-press device cases. Agent #1632 is minted and its card is published, anchored and verified live (`docs/evidence/2026-12-02-agent-card-*`); its wallet is bound (tx `e74156e9…`). Bundle epoch 3 is active (pressed on the device, commitment `6bcca9be…`, 69/69 active device cases). Exit met: after the real lease end (11:54:07 UTC) Claude Code was refused (`expired`, by the agent) and the seller refused a hostile agent presenting the unchanged expired permission (403 `expired`); wallet held 0.1 CCD, nonce and balance unchanged (`docs/evidence/2026-12-02-agent-expired.json`).

Exit: a real agent buys a service on testnet; an expired agent is refused. No simulated transaction hashes. If this slips, cut UI polish, agent count and Wi-Fi extras first.

## M4 Device controlled spending — Day 4

- [x] Device validates and signs the actual main-wallet payment bytes. Rebuilds the sponsored transferWithMemo itself (memo = request id); three live payments finalized with the device signature and matching memo: `20b245e2…` 0.1, `3d4217c3…` 0.3, `d628cc47…` 0.1 CCD. `docs/evidence/2026-12-04-m4-device-spending.json`.
- [x] Implement supervised countdown, physical veto and explicit approval. Live with the user at the board: an untouched countdown settled, a tap vetoed another and nothing moved (owner nonce 11, balance unchanged), a tap declined a hold request, and a 1.5 s hold settled 0.3 CCD.
- [x] Persist request IDs, spending reservations and account transaction nonce handling. Supervisor killed mid-countdown: the restart got the stored state and same signature back and the agent retry paid once. Reset of a pending request gives `aborted`, spend and nonce survive (`firmware/diagnostics/2026-12-04-caps-and-reboot.txt`).
- [x] Enforce both per-agent and fleet-wide caps on the device. With 0.5 of 0.6 CCD spent, 0.100001 more is `agent_budget`; a second agent (`sim-shopper`, **simulated**, unused wallet, no badge) inside its own caps is `total_budget` against 0.8 CCD.
- [x] Recheck expiry, payee, limits and connectivity before signing. `paymentProblem()` runs after the approval and before the signature; `Link lost` live in the device cases (no heartbeat for 6 s). Chain time is host-reported; the chain enforces the expiry. The other recheck branches share the code of the checks proved at request time.
- [x] Decline large payments while offline; no offline pool. Board unplugged: `device_offline`, nothing queued, nothing appeared after replug (button presses 0, owner nonce 14).

Progress (December 4, branch `m4-device-spending`): complete. PR #4 (M3) is merged. Device active cases 100/100, no-press 70/70, host tests 64 (device cases ran before two later countdown-gate fixes; after the first, caps and reboot passed; the fix itself is not yet proven by a press, see BUILD_LOG). Duplicate deliveries (3 concurrent per request at the supervisor, a changed-amount request, a repeat at the seller) left the owner nonce at 14.

Exit: supervised payment settles, veto does not, duplicate delivery cannot cause a second spend. A generic approval signature without settlement enforcement is insufficient.

## M5 Fleet view and evidence — Day 5

- [x] Build minimal fleet, request details and audit views. Read-only page served by the supervisor; checked in Chrome against the board (device counters, agents, requests, audit log; simulated agent labelled). `docs/evidence/2026-12-04-m5-dashboard-state.json`.
- [x] Separate submitted, confirmed, failed and unknown settlement states. "Failed" means proven never executed (expired unused); a transaction the chain rejected shows as unknown and stays counted, because the host cannot prove it is that payment. Only confirmed, refused, vetoed and declined were seen live; the rest are unit-tested. (Device OLED already shows a host-reported paid/failed result per signed payment since December 2; the device cannot verify it independently.)
- [ ] Add speaker alerts and Wi-Fi relay after the USB path is reliable. Speaker cut. Wi-Fi built December 5 at the user's request: the board joins the owner's Wi-Fi and connects out to the laptop, mutual proof of a pairing key, every line tagged and numbered; USB unchanged and preferred. Host tests against a simulated board, and the firmware's HMAC calls built natively match the host byte for byte (`firmware/test-native/check.sh`). Flashed; USB path re-verified live. Seen working over the owner's Wi-Fi network on December 5 (board 192.168.1.48 linked to the supervisor, Wi-Fi only; `docs/evidence/2026-12-05-board-chain-watch.txt`). Open only because the speaker is cut.
- [x] Add reconnect reconciliation and grouped routine notifications. Reconciliation live in M4 (kill and restart, replug). Repeated quiet outcomes collapse to one line (page code; not yet seen live with a repeat).
- [x] Persist decisions and anchor individual records or batch commitments on-chain. Hash-chained log, head anchored by RegisterData `33d5b3b9…` (entry 8). `npm run audit:anchor`.
- [x] Provide retained audit records and proofs if batching; show unanchored state honestly. `docs/evidence/2026-12-04-audit-log.json`; `npm run audit:verify -- FILE` checks it without keys or the supervisor, and refused a changed and a shortened copy.

Progress (December 4, branch `m5-dashboard`): done except the cut item. Entries 1–6 of the log were added later from stored records and are marked so; 7–8 were written live. A full paid request logged live is still to be recorded with epoch 5.

Exit: UI matches device and settlement state; recorded decisions have verifiable chain evidence. Simulated agents must be labeled.

## M6 Attack and recovery verification — Day 6

- [x] Test changed recipient, amount, asset and network. Recipient and amount refused by the board itself; asset and network by the supervisor (the device cannot see the network, see `docs/TRUST.md`). `docs/evidence/2026-12-04-attack-demo.json`.
- [x] Test stale lease, replayed approval and concurrent budget exhaustion. Older epoch, expiry past the lease and an old bundle refused on the board; a replayed approval returns the identical, already-used signature; five settled replays at once all return the original payment; five new requests at once reach the device one at a time and the board refuses on budget. Concurrency with budget left is unit-tested only.
- [x] Test device restart, USB/Wi-Fi disconnect and lost settlement response. Live in M4: reset of a waiting request, unplugged board, supervisor killed mid-countdown. Wi-Fi is cut.
- [x] Ensure uncertain settlement retains its budget reservation until reconciled. The board never releases an approved record: the 0.1 CCD signature from the failed veto-gate run is still counted after it expired unused. Supervisor `unknown` stays counted (unit test).
- [x] Demonstrate malicious agent behavior with deterministic replay for filming. `npm run attack -- host|agent`: 23 attacks, all refused, owner nonce unchanged. `docs/evidence/2026-12-04-attack-demo.json`.
- [x] Document remaining trust in chain APIs, firmware and pre-funded wallets. `docs/TRUST.md`.

Progress (December 4): complete. `sim-shopper` posing used a wallet that does not exist on chain and first crashed the request handler (HTTP 500, failed closed); now a refusal with a test.

Exit: repeatable attack demo; no duplicate settlement or budget bypass through retries/restarts.

## M7 Reproducible demo and submission — Day 7

- [ ] Freeze features and run a clean-install rehearsal. Software part done December 4: fresh clone, `npm ci`, check, 69 tests, demo, both firmware builds. Feature freeze is the user's call; a run on another machine has not been done.
- [ ] Record a video of at most three minutes. Shot list: `docs/VIDEO.md`. Needs the user.
- [ ] Finish hardware setup, environment configuration and demo instructions. `docs/DEMO.md` written; OLED wiring still to be soldered; nobody else has followed the instructions yet.
- [x] Prepare project description, explorer evidence and mainnet roadmap. Draft for the user to review: `docs/SUBMISSION.md`.
- [ ] Confirm repository remote and publish authorized source without secrets. Full history scanned December 4 for the three local secret keys: none found. The repository is private; publishing is the user's decision.
- [ ] Check submission contents and links.

Exit: another builder can reproduce the demonstrated flow; submission package is ready. No claim of production key security or 500 live agents.

Live demo (December 5): `npm run demo:live` starts seller and supervisor and opens an interactive dashboard: setup checklist read from board and chain, numbered demo steps as buttons, a panel showing what the board is asking, and each step's output and result. Steps borrow the board through the supervisor (USB or Wi-Fi) instead of needing it stopped. Checked live over USB: setup checks all read correctly; the hacked-laptop attack run from the page, 13 of 13 blocked, owner nonce 14 before and after. Paid steps from the page are not yet run (the permission had ~45 minutes left and researcher's cap is used up): do them with epoch 5.

## M8 Standalone device, as in the PRD — December 5 (branch `m8-standalone-device`)

The PRD has the device on Wi-Fi reading its agents' wallets itself and beeping/displaying what happened, with the laptop needed only for the daily signing. Added at the user's request after M7 prep.

- [x] Board reads the chain itself over Wi-Fi. Background task, wallet-proxy over HTTPS with Amazon roots pinned; agent wallet transactions and the owner account nonce every 12 s; read positions kept in flash. Live: a 0.05 CCD wallet purchase (`54b42c0c…`) appeared on the board within one poll, labelled with the payee from the reviewed permission.
- [ ] Flag what the owner never allowed: an owner transaction the board did not sign, an agent paying outside its list or above its own cap; "While you were away" summary. Built; not yet triggered live.
- [x] Permission countdown and renew reminder on the idle screen (clock from the explorer, display only). Seen in the status page data; the OLED itself not yet photographed.
- [x] Wi-Fi setup from a phone: hotspot with the password on the OLED, network saved only after a hold. The user set up their network this way. Security review fixes since (per-proposal code on page and OLED, full name, 60-bit password, 10-minute limit, Host check) are flashed but the code comparison has not been used live yet.
- [x] Read-only status page served by the board at http://boop.local. Live from the laptop; a foreign Host header is refused.
- [x] Laptop pairing without a Wi-Fi password (`npm run wifi:pair -- PORT --key-only`) and a fixed supervisor address (`--host NAME PORT`) for a supervisor off the board's network. Both live against this laptop; a DNS name as host is not tested, and no remote server has been set up.
- [x] Renewing the daily permission without the laptop. Built December 5: the board builds, signs after a hold and publishes the commitment from the owner account. Live: epoch 5 renewed from boop.local, RegisterData `1ebe2308…` finalized.

Exit: with only power and Wi-Fi, the board shows its agents' payments and flags unapproved spending; payment requests can come from a supervisor that is not on the same network.

## M9 Board page you can manage from — December 6 (branch `m9-board-ui`)

Added at the user's request: the status page looked rough and could not add agents, payees or wallets.

- [x] Redesigned page (served from flash, no external assets): Overview (permission time left, budget meter, renew), Agents (cards with limits, payees, wallet balance, key-on-board, badge), Activity, Settings; works on a phone. Seen live from the board over Wi-Fi (read-only) with no console errors; edit flows tested in Chrome against a local mock of the board's API.
- [x] Editing as a draft: add, edit and remove agents (up to 4) and payees (up to 3), change the daily budget; a review lists every change, then one `/renew` with the whole agent list; the board validates each leaf with the same parser as signing and asks for a hold. Builds; refused while read-only (checked live). Epoch 6 renewed from the page and published by the board (tx `be571fa6…86d2`, on chain). Not yet confirmed: a renewal with an edited agent list.
- [x] Agent wallet keys on the board: import from a Concordium Wallet export file or by pasting a key (owner key refused; saved after a hold), show (hold, code, one-time token, copy or download `.signkey`) or delete (hold). Accounts are still created in Concordium Wallet (Concordium needs an identity). Refused while read-only (checked live). Not yet: import, show and delete on the wired board.
- [x] Light theme matching the logo: paper background, mint and ink, Poppins Bold headings served from the board (OFL). Seen live at desktop and phone width.
- [ ] New agents still need a CIS-8004 badge from the laptop (`npm run agent:register`); without one, sellers refuse them. The page flags agents without a badge.

## M11 Vault: the board controls agent money on chain — December 6 (branch `m11-vault`)

Added at the user's request: an agent that holds its own funded key can spend without the board, so the board must control the money itself.

- [x] Contract `boop_vault`: pays agents only within the board-signed permission (leaf proof, payee list, auto cap, per-agent and total day budget, valid now); pause / resume / recall only with the board's signature; 13 local tests.
- [x] Deployed on testnet: `<13267,0>`, 1 CCD deposited by the owner. Rehearsal of every step on `<13268,0>` with a software key standing in for the board (evidence `docs/evidence/2026-12-06-vault-rehearsal.json`).
- [x] Agent and seller vault mode (`payFrom: "vault"`); seller sponsors and submits vault payments with fee-drain checks; tests.
- [x] Firmware: pause / resume / recall signed and sent by the board (3 s hold on the idle screen, page Vault card, serial); owner payments refused while paused. Builds; payload bytes match the SDK. Not flashed.
- [x] On the real board: flashed; `<13267,0>` activated with the board's epoch-6 permission; agent bought from the vault; pause and resume signed and sent by the board (evidence `docs/evidence/2026-12-06-vault-board.json`).; while paused both a vault purchase (refused by the vault) and a board payment (refused by the board on arrival) were refused live.
- [x] Above the auto cap, a vault agent asks the board (supervisor running): seen live, 0.10 CCD approved by hold and paid by the owner account, 0.30 CCD declined on the board, then approved by hold and paid. Small payments come from the vault, larger ones from the owner account after the board's countdown or hold. The vault and the board keep separate day counters (TRUST, known limits).
- [ ] Docs for judges: DEMO and VIDEO steps for the vault.

## M12 New payees: the board asks — December 6 (branch `m12-new-payee`)

Added at the user's request: agents meet shops nobody listed in advance, so a payee outside the list goes to the board instead of being refused.

- [x] Agent: a payee not in its leaf is never paid alone; with a supervisor it becomes an owner request (any amount up to the hold limit). Without one it is still `payee_not_allowed`.
- [x] Supervisor: accepts unlisted payees except the owner and any agent wallet, marks the record `newPayee`.
- [x] Firmware: unlisted payee shown as "NEW PAYEE" with the full 50-character address; hold only, never a countdown; refused if it is any agent wallet (`payee_is_agent_wallet`); checked again before signing. Both profiles build.
- [x] Seller: an owner-signed payment to it is accepted without the list check; `npm run seller -- --shop ADDRESS` runs a second shop on port 4030 paid to an unlisted account. `agent:buy` and the MCP tool `buy_url` take any seller URL.
- [x] Board page: each agent card says what happens with anyone else. Tests: 85 pass.
- [x] Live on the board (epoch 9): shop paid to an unlisted account `3eyGNwsC…uBG1F5`; the board showed NEW PAYEE (`hold new_payee`), a tap declined, a hold paid 0.05 CCD from the owner account (`f6c63f55…fb6b`); the owner account as shop was refused by the agent. Evidence `docs/evidence/2026-12-06-new-payee-board.json`.

## M13 The board updates the vault itself — December 6 (branch `m13-vault-auto-activate`)

At the user's request: a new epoch no longer needs `npm run vault -- activate`.

- [x] Firmware: once a board renewal is on chain (or at boot, if the board's published permission is newer than the last one it activated), the board sends `boop_vault.activate` from the owner account with the published envelope and its stored signature. No extra hold: the renewal's hold approved that permission and the vault checks the signature. Pause is left as it was. Activated epoch kept in NVS; page shows "Permission in the vault: epoch N"; retry from the wired page ("Send permission to vault") or serial `vault activate`.
- [x] Payload equals the SDK's (291 bytes); publish buffer raised to 768 hex characters (an activation is 702).
- [x] Live: after flashing, the board activated epoch 9 by itself (`3ca58711…b1a3`); the researcher then bought 0.05 CCD from the vault (`820d705b…3a1f`). Evidence `docs/evidence/2026-12-06-vault-auto-activate.json`.
- [ ] Seen right after a renewal from the wired page (same send path, different trigger).

## M16 Verified by Concordium badge and the registry MCP server — December 7 (branch `m16-badge`)

- [x] Agent #1632's card carries the Verified by Concordium badge (built with the registry MCP server's `build_agent_badge`) and a Boop supervision extension naming the vault; anchored on chain (`f8525748…b5d0`). Concordium's `check_badge`: valid, 15/15 checks (`docs/evidence/2026-12-07-verified-badge.json`).
- [x] Sellers, `agent:register -- check` and the dashboard ask the registry MCP server (`check_badge`); an invalid badge is refused. Unit-tested; live verdict `ok` from the check command.
- [ ] A live purchase through the seller with the registry check on.

## Scope decisions

No voice approval, offline pool, wearable, mainnet, (vault: added on December 6 at the user's request, M11), full MCP/A2A implementation, or elaborate settings UI during this sprint. A button and OLED are the essential human interface. Speaker is secondary. Use CCD testnet units, with illustrative fiat conversions labeled if added.

## Carryover for November 25

User requested pausing on November 24. Resume with OLED/button wiring, USB connection and physical firmware validation, then hardware signing and testnet proof. M1 remains incomplete; M2 depends on its exit gates. Remaining milestones are unchanged.

## Immediate next tasks (December 6, deadline December 9 23:59 UTC = December 10 05:29 IST)

Checked against the PRD and the final submission rules (six required fields; scoring: technical 30%, usefulness 25%, creativity 20%, judge can run the core flow 15%, presentation 10%).

0. M11 vault on the real board (see M11), then decide by the evening of December 8 whether the demo uses it.
1. Wired board session: import, show and delete a key; renew with an edited agent list; tap to stop Wi-Fi setup; trigger a red alert live (agent wallet pays an unlisted payee); one supervised and one hold payment; `audit:anchor`. Epoch 6 ends 2026-12-07 09:26 UTC.
2. Solder the OLED wiring before filming.
3. Update `docs/SUBMISSION.md` (M8/M9, current evidence table with CCDExplorer links, agent #1632, registry `<12802,0>`), `docs/VIDEO.md` (board page and standalone board) and the README.
4. Record the video (3 minutes at most).
5. A path for judges without the board: `npm run demo` and the video, stated in the README.
6. Merge PR #8 into main, make main the GitHub default branch (now `plan-boop-build-6f2ad749`, which stops at M1), rescan history for secrets, then the user makes the repository public.
7. Submit on encodeclub.com: details, repo, video, testnet link, components, path to mainnet.
