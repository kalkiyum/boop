# Boop handover

Updated December 6, 2026 (M11: vault contract controlled by the board; M10: agents tab usability; M9: board page redesign, agent editing, wallet keys). For Codex, Claude Code, or the next developer. Read `AGENTS.md` first. Sections below the line "History" are kept as written at the time and may be out of date.

## Current position

- December 7, M16 (branch `m16-badge`, stacked on `m15-docs`): agent #1632's card now carries the Verified by Concordium badge (Concordium's checker: valid) and names the vault; sellers also ask Concordium's Agent Registry MCP server (`check_badge`) before accepting a payment. Setting the card: tx `f8525748…b5d0`. In the submission form, tick Agent Registry MCP server too. Merge PR #13 first, then this one.
- December 7, M15 (branch `m15-docs`, from main `e417c6b`): docs rewritten for hackathon readers (README with logo, setup, proof; neutral guides; VIDEO.md removed). PR open, not merged. The GitHub default branch is now main. Before going public: decide whether to drop AGENTS.md, CLAUDE.md, handover.md, BUILD_LOG.md and docs/MILESTONES.md, then make the repo public (deadline December 9, 23:59 UTC).
- December 7: permission epoch 10 active (renewed on the device page, published c76301cc…, activated in the vault by the device itself; expires 2026-12-07 19:41 UTC). Demo video recorded on it (evidence docs/evidence/2026-12-07-demo-run-epoch-10.json). M14 also fixed the device staying on a payment result (pause hold and idle face blocked after any payment). Branch `m14-oled-idle` is pushed, not yet merged into main. Before a live demo, restart long-running sellers (their testnet gRPC connection can go stale). Follow-ups: seller reconnects after a timeout; supervisor names lookup failures instead of `bad_agent_signature`; docs and SUBMISSION.md wording (device, vault now built).
- December 6, M14 (branch `m14-oled-idle`, from main `47b0da3`): OLED polish for the demo video. After 20 s with nothing to show, the status screen gives way to Boop's robot eyes (look around, blink; shut with "agents paused" when paused; captions "renew today" / "no permission"). A press brings the status screen back; requests, notices, alerts and setup draw as before; the 3 s hold still pauses. The idle line says "WiFi ok" instead of "WiFi +laptop". User-facing text says "device" instead of "board" (OLED, device page, setup page, laptop dashboard). Flashed; the eyes need the user's visual check.
- December 6: M12 and M13 merged into main through PR #10 at the user's request. Continue new work on a branch from main. Next: the in-world test with the user (renewal from the wired page → board publishes and activates the vault; new-payee and vault purchases).
- December 6, M13 (branch `m13-vault-auto-activate`, stacked on `m12-new-payee`): the board activates each renewal it publishes in the vault by itself, so `npm run vault -- activate` is no longer needed after a board renewal. Flashed; seen live at boot (vault epoch 7 → 9, `3ca58711…b1a3`), then a vault purchase (`820d705b…3a1f`). Not yet seen right after a fresh renewal. The board's mDNS name `boop.local` was flaky after flashing; its IP `192.168.1.38` answered. See `docs/MILESTONES.md` M13.
- December 6, M12 (branch `m12-new-payee`, from main `f0d6846`): an agent asking to pay an account outside its list now goes to the board ("NEW PAYEE", full address, hold only, owner account pays) instead of being refused; never to the owner or an agent wallet; the vault still pays listed payees only. Flashed and **seen live** on epoch 9 (tap declined; hold paid 0.05 CCD to the unlisted account `3eyGNwsC…`, tx `f6c63f55…fb6b`; evidence `docs/evidence/2026-12-06-new-payee-board.json`). The board is on epoch 9 (expires 2026-12-07 14:17 UTC); the vault still has epoch 7 active, re-activate with `npm run vault -- activate http://boop.local/bundle.json --submit` before vault purchases. Run the supervisor with `docs/evidence/2026-12-06-bundle-epoch-9.json`. See `docs/MILESTONES.md` M12.
- December 6: M9, M10 and M11 merged into main through PR #9 (at the user's request; it also lands #8's commits). Continue new work on a branch from main. The seller and supervisor ran in the background for the live tests; restart them for a demo (`npm run demo:live`). Epoch 7 is active in the vault until about 2026-12-07 14:09 UTC.
- December 6, M11 (branch `m11-vault`, from `m10-board-usability` `cd6a951`): the vault. Agents pay from contract `<13267,0>` on testnet, only within the board-signed daily permission, and only the board can pause, resume or recall it. Contract, laptop library, agent and seller vault mode, testnet rehearsal (`docs/evidence/2026-12-06-vault-rehearsal.json`, software key, not the board) and firmware (board signs and sends pause/resume/recall itself) are done and tested. **Live with the real board:** flashed, vault activated with the board's epoch-6 permission, researcher (now `payFrom: vault`) bought from it twice, the user paused and resumed from the board's button (evidence `docs/evidence/2026-12-06-vault-board.json`). Above the auto cap the agent asks the board through the supervisor (seen live: hold approved 0.10 and 0.30 CCD, a decline refused). Demo needs `npm run seller` and `npm run supervisor -- wifi` (or `demo:live`) running. epoch 6 expires 2026-12-07 09:26 UTC, renew then re-run `npm run vault -- activate http://boop.local/bundle.json --submit`. Next, with the board wired: flash over COM; renew from the page; `npm run vault -- activate http://boop.local/bundle.json` (dry run, then `--submit`); `npm run vault -- status`; set `"payFrom": "vault"` for researcher in `config/testnet.json`; `npm run agent:buy` (paid from the vault, agent wallet unchanged); pause from the board (3 s hold), buy refused (`vault_paused`), resume. Fallback if not solid by the evening of December 8: demo the M10 flow. Details: `BUILD_LOG.md` and `docs/MILESTONES.md` M11.
- December 6, M10 (branch `m10-board-usability`, from `m9-board-ui` `8641a39`): Agents tab usability. Each agent card shows its limits as an approval ladder (pays alone / countdown / hold / refused) plus most per day and wallet refill, with a "Next:" hint when it cannot pay yet; a six-step "How to add an agent" guide; the agent dialog previews the ladder live. Built for both profiles and checked in Chrome against a local mock; **not flashed yet**. Next: flash over COM, look at it live and at phone width, then continue the M9 list below.
- December 6, M9 (branch `m9-board-ui`, from main `3736afa`): redesigned board page with agent/payee/budget editing (draft, review, one renewal with a hold) and agent wallet keys kept on the board (import from a Concordium Wallet export, show or delete after a hold). Flashed; read-only side verified live. Light theme matching the logo (Poppins Bold headings served from the board, mint/ink colours). Epoch 6 was renewed from the new page and published by the board (tx `be571fa6…86d2`). Next with the user: plug the board's USB port, import W's key from `~/boop-secrets/` (or the wallet file), test show/delete, tap-to-stop Wi-Fi setup, then the demo session and video. Full remaining list: `docs/MILESTONES.md` "Immediate next tasks". PR #8 now targets main (5 commits). The GitHub default branch is still `plan-boop-build-6f2ad749` (M1 only) and the repo is private: fix both before submitting. The page lives in `firmware/src/web_assets.h`; the mock server used for browser testing is not in the repo.
- December 5, M8 (branch `m8-standalone-device`, stacked on `m5-dashboard`): the board, on Wi-Fi, reads its agents' wallets and the owner nonce itself (wallet-proxy, HTTPS) and shows payments / red alerts on the OLED; setup hotspot `Boop-Setup-XXXX` (password on the OLED, hold to confirm); read-only page http://boop.local. The board is on the user's Wi-Fi and this laptop is paired (`~/boop-secrets/wifi-pair.key`); Wi-Fi link verified live. Board is in beacon mode (`wifi-host -`). Next: epoch 5 session (activate, paid steps, trigger a red alert for the video, e.g. a wallet payment to an unlisted payee), then video. See `docs/MILESTONES.md` M8.
- December 5: `npm run demo:live` is the demo entry point (seller + supervisor + interactive dashboard, see `docs/DEMO.md`). The board has Wi-Fi as a second link (now verified on the user's network). Scripts that touch the board take `supervisor` to borrow it. Next: pair Wi-Fi, activate epoch 5 from the dashboard, run every step over USB and Wi-Fi, then the video.

- M1 to M4 done. PR #4 (M3) merged to main (`e6e3e37`). M4 is on branch `m4-device-spending`; PR #5. M5 and M6 are on `m5-dashboard` (PR #6, stacked on #5). Next, M7: clean install passed and DEMO/VIDEO/SUBMISSION docs are drafted; video, publishing and feature freeze need the user. Attack demo: `npm run attack -- host PORT BUNDLE` (supervisor stopped) and `npm run attack -- agent BUNDLE` (seller and supervisor running).
- Bundle epoch 4 (v3) is active until 2026-12-04 19:32 UTC; next activation is epoch 5 or higher. Owner next nonce 14, device last signed **14** (an unsubmitted, expired test signature; next payment is hold-only), agent wallet 0.1 CCD (nonce 4). Device: 24/32 records, spend 0.6 of 0.8 CCD, researcher's cap used up. With epoch 5: rerun `scripts/hardware-veto-gate.py` (half-second presses), the active device cases, and one live paid request followed by `audit:anchor`.
- Evidence: `docs/evidence/2026-12-04-m4-device-spending.json`, `firmware/diagnostics/2026-12-04-*`. `2026-12-04-bundle-v3-active-rx-overflow.txt` is a kept failing run: two payment commands came back `unknown_command` with the default 256-byte serial buffer (truncation inferred); no repeat since the buffer is 2048 bytes.
- Host commands: `npm run seller`, `npm run supervisor -- PORT BUNDLE.json` (one process may hold the port), `npm run agent:buy`, `npx tsx scripts/duplicate-check.ts BUNDLE.json AGENT`, `scripts/hardware-cap-check.py` (needs a bundle with spend). `npx tsx scripts/owner-check.ts` reads nonce and balance.
- Open with the user: submission deadline; OLED wiring is marginal (solder it); main account is sponsor, publisher, payee and seller. Agent wallet key W was pasted in a chat, so keep only capped test funds there.

History

## Resumed — November 25, 2026

User resumed hardware bring-up and authorized upload. SH1106 firmware uploaded successfully through `/dev/cu.usbmodem5D011208551` (USB VID:PID 1A86:55D3). Esptool detected ESP32-S3 revision v0.2 with embedded 8 MB PSRAM; all written segments passed hash verification and the board reset. This is upload evidence, not proof of runtime memory or visible display/button operation.

Diagnostics print to UART0 and connected native USB. Current SH1106 firmware is uploaded through COM `/dev/cu.usbmodem5D011208551`. Runtime: flash=16777216 bytes; PSRAM heap=8386279 bytes. Earlier five button events were seen. User now confirms single-press, three-second hold without repeating, and release/repress behavior work.

Detailed diagnostics now find OLED 0x3C on SDA=8/SCL=9 at 100 kHz and 10 kHz, with both idle lines high in 100 samples and no timeouts. Reversed pin mapping finds no device. The initial no-ACK condition changed; its physical cause is unknown. Once ACK appeared, U8g2 initialization hung. Releasing Wire before oled.begin fixed this: initialization and first-frame submission return, with repeated live heartbeats. See `firmware/diagnostics/2026-11-25-oled.txt`. User confirmed on November 25: “I tested screen is working now.” The SH1106 profile works with this panel; retain it. Button counter and hold/release behavior are now user-confirmed.

Fixed overly strict PSRAM equality warning: Arduino reports usable heap, not physical capacity. Startup bus diagnostics probe only GPIO8/9; runtime `d` was removed in signing firmware. Both display profiles are built; only SH1106 uploaded.

## Current signing increment — November 25

Fixed demo-signing firmware is built for both display profiles and uploaded to SH1106 through the working COM port. A test-only Ed25519 seed is generated on-device using an enabled early-boot hardware entropy source and persisted in unencrypted NVS (`boop-demo`). No private key export path, payment, RF/audio or eFuse changes. Public key is available using `key`.

Host command: `npm run hardware:demo -- /dev/cu.usbmodem5D011208551`. Check matching challenge prefix on OLED, release and press GPIO4 within 60 seconds. Optional final argument pins a recorded public key. Fixed tuple/domain is documented in firmware/README.md; this signature cannot be treated as transaction authorization. Replay persistence/owner binding are not implemented.

Node 22: npm ci, check, all 15 tests and six-scenario demo pass. Both firmware profiles compile (21,324 bytes static RAM; 334,785 application bytes). Physical signature verified with Node and retained at firmware/diagnostics/2026-11-25-signing-proof.json; changed challenge rejected. Hardware reset preserved public key. Malformed, oversized, opaque-sign, busy and cancel commands behaved correctly. Both attempted unattended expiry runs were interrupted by button events/signatures (logs retained). User confirmed both presses were theirs; the interrupted checks do not indicate unexplained GPIO activity. A subsequent untouched 60-second request expired without signing; malformed/overflow/busy/cancel checks and reset key persistence passed. Evidence: firmware/diagnostics/2026-11-25-signing-expiry-pass.txt. Matching-display acceptance remains pending. Held-at-boot and missing-display physical edge tests remain pending. M1 stays incomplete until remaining physical acceptance and real testnet payment evidence exist.

## Repository and starting commands

Origin: `git@kalki:kalkiyum/boop.git` (GitHub `kalkiyum/boop`). Main checkout: `/Users/mac/Public/freelance/hackathon/boop`.

Continue in the existing linked worktree; do not try to check out its branch in the main checkout while it is already attached here:

```sh
cd /Users/mac/.paradev/worktrees/boop/start-project-tell-understand-6f2ad749
git status --short --branch
git log -5 --oneline
git remote -v
npm ci
npm run check
npm test
npm run demo
```

Active branch: `plan-boop-build-6f2ad749`, tracking `origin/plan-boop-build-6f2ad749`. Foundation commit `9b19d4e` was successfully pushed on November 24, 2026. Determine subsequent delivery state from `git status -sb`, `git log` and `git ls-remote --heads origin plan-boop-build-6f2ad749`. PR #1 is open against main: https://github.com/kalkiyum/boop/pull/1. Main did not exist; created it at the original empty initial commit d1c6cc2 so the PR reviews all Boop work. No merge requested or performed; GitHub default branch remains the development branch.

## Implemented and checked

- `packages/protocol/src/policy.ts`: draft permission and request types, amount validation, auto/supervised/explicit/blocked classification.
- `packages/protocol/src/signing.ts`: deterministic permission bytes/digest, not Concordium transaction signing.
- `packages/protocol/test/policy.test.ts`: 12 passing tests including software Ed25519 tamper rejection.
- `scripts/demo.ts`: six policy scenarios; no network or hardware effects.
- Current Node checks pass with 16 tests. Both firmware profiles previously compiled successfully (21,324 bytes static RAM, 334,785 application bytes each), with no firmware changes in this increment. GitHub Actions on the pre-integration commits passed; inspect PR checks for the latest push. Initial USB enumeration found only Bluetooth ports; November 25 upload succeeded as described above. User confirmed visible screen operation; basic button acceptance passes; held-at-boot and absent-OLED edge checks remain pending.

OLED/button bring-up firmware now exists in `firmware/src/main.cpp`, with SH1106 and SSD1306 PlatformIO profiles. SH1106 has been flashed; runtime diagnostics and user-confirmed visible screen operation pass. Single-press and hold/release acceptance passes; held-at-boot check remains pending. No coordinator, dashboard, Merkle tree, durable reservation engine, x402 adapter or testnet transaction exists yet. Device demo-signing implementation is described above; acceptance must be based on retained evidence. Do not report these as completed.

## Next tasks in order

1. Missing-OLED gate passed November 27. Restore OLED SDA8/SCL9 with USB unplugged and confirm with `scripts/hardware-oled-check.py ... restored` plus visible output.
2. The funded testnet wallet connects to Boop. Find a reviewable enrollment flow for a separate device account. The extension 2.12.2 credential-key update path has a fee calculation and prompt display blocker. Identify the agent framework to integrate.
3. Implement device-side reconstruction against the sponsored CCD vector. Verify a testnet facilitator with an explicit fee payer and prove an actual x402 payment.
4. Complete M1 gates, then signed Merkle bundles in M2. Keep the hardware demo identity separate from payment keys.

## Security and product decisions

- Agent wallet exposure is bounded by funding; lease expiry cannot freeze already-held funds.
- Device governs the main wallet. Host/relay cannot authorize payments merely by reporting approval.
- Policy context inputs are trusted enforcement state, never values supplied by an agent.
- Daily cap is hard; explicit approval cannot override it or allow an out-of-scope payee.
- Allowance renewal tops up to a cap, includes fees/pending amounts and prevents duplicate funding.
- Persistent reservations and request IDs must handle retries, concurrency, restarts and uncertain settlement.
- Software test keys are not hardware custody; ESP32 is not a secure element.
- No voice, offline pools, wearable, mainnet or contract vault in initial scope.
- November 27: user approved exporting keys of separate throwaway testnet accounts only (device account, facilitator sponsor). Main funded account keys never leave the wallet.

## Documents and source material

- `docs/MILESTONES.md`: seven-day acceptance checklist.
- `docs/ARCHITECTURE.md`: trusted boundaries and protocol design.
- `docs/INTEGRATIONS.md`: official Concordium references and unresolved checks.
- `firmware/README.md`: bring-up requirements.
- `BUILD_LOG.md`: historical session log; append new entries.
- Original PRD, local host only: `/Users/mac/.paradev/host/7860a7c0-5c4f-4a4b-b307-9eadad8e1332/attachments/22bb3dcc-6cf7-42a5-904b-33f3fc1d8e93/22bb3dcc-6cf7-42a5-904b-33f3fc1d8e93.docx`. Repository documents capture the agreed MVP; the attachment is not required to run the foundation.

## Daily delivery and assistant switching

User explicitly authorized commits/pushes and requested daily delivery. Follow `AGENTS.md`: update milestones/log/handover, review files for secrets, run checks, commit and push the development branch, then verify remote HEAD. Never force-push. This is a session workflow, not an unattended scheduler.

To start Claude Code, open this worktree and say: “Read CLAUDE.md and handover.md, inspect the current Git state, and continue Boop from the first unfinished M1 task. Keep the build log and handover current and push completed work.”

## Read-only testnet increment and context continuity

`npm run testnet:check` now connects to the official testnet endpoint with TLS, checks the full pinned genesis hash and reports finalized block data. SDK 12.0.3 is pinned. Optional public account argument reads balance/nonce at that finalized block. Live node evidence: docs/evidence/2026-11-25-testnet-node.json. User supplied a public account on November 27; verification is recorded below. No payment or registry proof. Agent framework/start-fresh preference remains unspecified.

Checks: Node 22 npm ci/check/test/demo pass (16 tests). npm audit has two moderate findings via SDK uuid dependency; details in docs/INTEGRATIONS.md. Next: complete remaining hardware acceptance and design device payment-key enrollment/transaction encoding without reusing the demo key or exporting browser-wallet private keys.

User requested automatic context compaction. Local ~/.codex/config.toml already sets model_auto_compact_token_limit=300000; no setting changed. Active-session loaded configuration is not exposed by available tools. Keep this handover and BUILD_LOG updated across compaction; compaction does not remove usage/rate limits.

## November 27 — User testnet account verified

Public address: `4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj`. Existing read-only CLI verified the pinned testnet genesis, fetched account at finalized height 51331422 and reported 20000000000 microCCD (20,000 test CCD), next nonce 1. Evidence: `docs/evidence/2026-11-27-testnet-account.json`. Evidence timestamp is UTC (November 26); session date is India time (November 27).

No transaction, account-key update, signature of ownership, or device enrollment was performed. This public account is not automatically controlled by the ESP32. Next implementation needs a separate device payment-key enrollment path and exact transaction validation; never fund/reuse the existing hardware-demo key. M1 still lacks actual paid-request/settlement and registry evidence. No firmware/source changes this session; live account query and documentation diff checked. Continue on `plan-boop-build-6f2ad749`, PR #1.

## November 27 — Reconnected board; separate payment candidate flashed

User reconnected OLED GPIO8/9 and GPIO4 button and authorized proceeding.
SH1106 firmware updated/uploaded with hash verification on the same COM port.
`payment-key` exports a separate public candidate from `boop-pay-test` NVS;
no payment-signing command. Original demo key unchanged. Temporary candidate seed
wiped from RAM after derivation; unencrypted NVS/testnet restriction unchanged.

Physical check `scripts/hardware-keys.py` passed: distinct keys, reset observed,
both identities persisted, OLED 0x3C ACK, unsupported payment-sign/export commands
rejected. Public evidence: firmware/diagnostics/2026-11-27-payment-key.json.
Node22 npm ci/check/test/demo passed (16 tests); both firmware profiles compiled
(21,356 static RAM / 335,189 application bytes). Prior SDK audit findings remain.
No pending request or open serial monitor. Visible screen content after this
flash has not been reconfirmed by the user; ACK is not visual proof.

Important correction to prior conversational plan: a random device key alone
cannot create a Concordium account. Credential deployment or an owner-approved
key update is required. Read docs/DEVICE_ENROLLMENT.md. Asked user which wallet
application holds their funded testnet account; answer pending. SDK includes
UpdateCredentialKeys, but wallet-interface support remains unverified. No account
changes, funding or payment. Do not request private-key/identity exports.

Next: determine wallet flow; implement on-device enrollment fingerprint/context
confirmation and finalized key/threshold verification before funding. Then exact
transaction parsing/signing and durable replay/budget state. Remaining physical
matching-display/held-button/missing-OLED checks still pending. Active branch
plan-boop-build-6f2ad749, PR #1; commit/push this increment and verify remote HEAD.

## November 27 — Browser extension confirmed; read-only connection page

User confirmed browser extension. Added `npm run wallet:check`, serving only on
127.0.0.1:8787. Node process was left running for user connection (exec session
92027; inspect listener before starting another). Static page checks pinned
testnet genesis and the previously verified account, clears stale results on
wallet events. No signing, account mutation or report upload endpoint. User must
open page in extension browser, connect and return public result + installed
extension version. Actual wallet interaction is not yet tested.

Official repository inspected at 4b9868b188206e7171a53ce2142d154d3beba1ea:
UpdateCredentialKeys lacks an explicit public API overload, but generic runtime
SDK serialization/parsing suggests a potential route. Neither support nor lack
of support is established for the user's installed version. Details and pinned
sources in docs/DEVICE_ENROLLMENT.md. Do not replace it with UpdateCredentials or
force a key-changing transaction as a capability probe.

Validation: Node22 check/test/demo pass (18 tests, including mocked wallet
wrong-network/account rejection and change-event invalidation); JS syntax check
and live HTTP routes/CSP/POST/foreign Host rejection pass. Initial fetch-based
Host test failed because fetch did not send the overridden Host; raw node:http
confirmed server rejection. Firmware unchanged, no new flash/build needed.

Next: collect actual extension result/version, prepare reviewable enrollment
only if supported, and verify device fingerprint and finalized key/threshold
binding. No payment or enrollment yet. Continue plan-boop-build-6f2ad749, PR #1;
push this increment and verify remote HEAD.

## November 27 — Browser API CSP fix

User screenshot showed extension open but window.concordium absent. Installed
public extension manifests show 2.12.2. Original page CSP blocked the bundle's
WebAssembly initialization; reproduced in isolated headless Chrome using public
inject.js only, with before/after evidence in docs/evidence/2026-11-27-wallet-csp.json.
Added wasm-unsafe-eval (not general unsafe-eval) and five-second provider/event
wait. 19 tests/check/demo pass, live response header verified. Checker restarted
on 127.0.0.1:8787 (exec session 20746); old server/probe server stopped. No wallet
storage accessed, signed-in browser attachment, account change or signature.
Next user step: reload page, Connect and check, return public result. Extension
version no longer needs asking (2.12.2 found in both installed Chrome profiles);
actual provider connection and enrollment remain unverified. Current branch
plan-boop-build-6f2ad749 / PR #1; commit/push this fix and verify remote HEAD.

## November 27 — Live wallet connection and finalized key check

User returned a successful browser checker JSON report. Testnet genesis and
expected address matched. Recorded the supplied report in
`docs/evidence/2026-11-27-wallet-connection.json`. Browser connection acceptance
passes. Ownership signature and device enrollment are still open.

`npm run testnet:check -- PUBLIC_TESTNET_ACCOUNT_ADDRESS DEVICE_PUBLIC_KEY_HEX`
now reports finalized account and credential thresholds and public key matches.
The live check found one wallet key at credential 0/key 0 and the device key
absent. Balance was 20,000 test CCD and next nonce 1 at height 51332164.
See `docs/evidence/2026-11-27-wallet-credential-check.json`.

The exact wallet release 2.12.2 locks SDK 12.0.2. Its SDK round trip drops the
credential count needed for fee calculation. Reproduced the `TypeError` offline
with a synthetic payload and confirmed the calculation works when the count is
restored. The wallet's generic prompt also displays the replacement keys as
`[object Object]`. See `docs/DEVICE_ENROLLMENT.md` for pinned source and details.
No wallet mutation or payment was attempted.

Node 22 npm ci/check/test/demo passed (19 tests). Live positive and negative
public key comparisons and malformed key rejection passed. Firmware unchanged.
Branch `plan-boop-build-6f2ad749`, PR #1. The previous checker listener remains
at 127.0.0.1:8787. No further browser action required for connection acceptance.

Next: with the user at the board, run the existing hardware demo and confirm the
OLED request code before the press. In parallel with remaining M1 checks,
verify an enrollment path that presents the full new keys and threshold and uses
a separate testnet account. Rehearse with synthetic keys before any account
mutation, then verify the device candidate on the finalized chain.

## November 27 — Physical signing challenge

User reconnected the ESP32. The COM bridge enumerated at
`/dev/cu.usbmodem5D011208551` (VID:PID 1A86:55D3). Started the hardware demo
with its previously recorded public key pinned. The board accepted fresh
challenge `bbcd715f` and returned a signature. The host verified it and rejected
a changed challenge. Public proof is in
`firmware/diagnostics/2026-11-27-display-challenge.json`.

The user confirmed they matched the OLED code, demo amount and recipient before
pressing. This passes the visual acceptance check. Node 22 `npm ci`,
`npm run check`, `npm test` (19 tests) and `npm run demo` passed. Branch
`plan-boop-build-6f2ad749`, PR #1.

Next: coordinate the held-button and missing-display checks. For held-at-boot,
capture the press count with the button held through reset, then release and
verify a new press counts once.
Track payment-key enrollment separately in `docs/DEVICE_ENROLLMENT.md`.

## November 27 — OLED confirmation and held-button acceptance

User confirmed they matched the OLED code, amount and recipient before pressing
for challenge `bbcd715f`. Closed that M1 acceptance item and updated the public
proof. For the next challenge, asked the user to hold the external GPIO4 button.
When the board logged a press, the host reset it over the COM bridge and sent
challenge `70c3161f`. Two heartbeats showed zero presses with the request
pending. After the release and fresh-press instruction, the board logged count
1 and emitted a valid signature. Verification against a changed challenge
failed as expected. Raw trace: `firmware/diagnostics/2026-11-27-held-button.txt`.

The user confirmed holding through reset until the release prompt, then
releasing and pressing once again. This closes the held-button gate. Serial
port is free. Before the missing-OLED check, have the user unplug USB,
disconnect the OLED SDA and SCL wires, then reconnect USB. Check that the
startup scan finds no OLED and a demo request returns `unavailable`. Unplug USB
before restoring SDA to GPIO8 and SCL to GPIO9, then confirm I2C detection again.

Firmware unchanged. Node 22 type check, 19 tests and the policy demo passed.
Active branch `plan-boop-build-6f2ad749`, PR #1. M1 remains in progress. The
missing OLED check, device key enrollment, testnet registry confirmation and
paid request settlement remain open.

## November 27 — Testnet registry and sponsored CCD vector

M1's testnet registry gate passed. Concordium's hosted registry MCP
`contract_info` lookup yielded CIS-8004 `<12802,0>` and CIS-8 `<12801,0>`.
`npm run testnet:check -- --registry` verified both module references and
direct CIS-0 support against the pinned TLS testnet node at finalized height
51332536. Evidence in `docs/evidence/2026-11-27-testnet-registry.json`.

The x402 v2 exact spec uses a V1 CCD transfer with a named fee sponsor.
Added an offline SDK cross-check for its unsigned header, payload and signing
digest in `packages/concordium/test/sponsored-ccd.test.ts`. The default x402
facilitator did not advertise Concordium in a live capability check. Find a
testnet sponsor or configure the reference implementation with a dedicated
sponsor signer. Sources and trust boundaries are in `docs/INTEGRATIONS.md`.

Node 22 npm ci, type check, 20 tests, policy demo, registry live query and
invalid registry argument rejection passed. Firmware unchanged. No device
payment signing, account enrollment, agent registration or settlement.

Branch `plan-boop-build-6f2ad749`, PR #1. Remaining M1 gates are missing OLED,
separate testnet device enrollment and a finalized paid request. User has been
asked to power off USB, remove OLED SDA GPIO8 and SCL GPIO9, and reconnect USB.
Wait for confirmation before reset or serial commands. The local test harness
`/tmp/boop-oled-check-2026-11-27.py` accepts port, `missing` or `restored`, and the
pinned demo public key. It verifies a fresh boot, scan and heartbeat. In
`missing` mode it also sends a fresh demo request and expects `BOOP_ERROR
unavailable` with no pending request or signature. Capture a passing trace in
`firmware/diagnostics/`, then have the user restore the wires with USB unplugged
and verify address 0x3C and visible OLED output.

## November 27 — Missing OLED blocks signing (latest, Claude Code)

Codex hit its usage limit right after the user confirmed the jumpers were
removed; Claude Code took over at `559f92e`. The harness is now committed as
`scripts/hardware-oled-check.py` (run with the worktree `.venv/bin/python`,
which has pyserial; system python3 does not). `missing` mode passed: no I2C ACK
on any scan, `display_initialized=0`, fresh demo request rejected with
`BOOP_ERROR unavailable`, no pending/signature, pinned demo key
`304b4049…361b` unchanged. Trace `firmware/diagnostics/2026-11-27-oled-missing.txt`.
M1 missing-OLED item closed.

Wiring restored; `restored` mode passed (ACK 0x3C, display_initialized=1, same
demo key; trace firmware/diagnostics/2026-11-27-oled-restored.txt). User visual
confirmation of OLED text after restore was requested. Remaining M1 gates: separate testnet device
enrollment (wallet 2.12.2 UpdateCredentialKeys blocker, see
docs/DEVICE_ENROLLMENT.md) and a finalized paid x402 request with explorer link
(needs a Concordium testnet sponsor/facilitator). The wallet checker listener on
127.0.0.1:8787 (PID 8001) is still running from the Codex session.

## November 27 — Enrollment tool and x402 plan

Restored OLED passed detection (trace committed); the user had not yet
confirmed visible text when they said "go ahead" — still ask.
User approved the throwaway-account route. Added `npm run enroll:device`
(see docs/DEVICE_ENROLLMENT.md "Approved route"). 25 tests pass on Node 22.
Not yet run against a real account.

Waiting on the user to: create two new accounts in the browser wallet
(A = device account, B = facilitator sponsor), use Activity → Request CCD on
each, export each account's private key to a folder outside the repo, and
send the paths. Then: run `.venv/bin/python scripts/hardware-keys.py` to
reconfirm the live device key, dry-run enrollment for A, show the user the
review, submit with its code, retain evidence in docs/evidence/.

After enrollment: firmware command to reconstruct and sign the V1 sponsored
transfer (display recipient/amount/sponsor, fresh press, nonce/expiry checks),
a host AccountSigner returning {0:{1:sig}}, local `@x402/concordium`
facilitator with account B, local paid resource paying the main account, then
one finalized paid request with explorer link to close M1.

## November 27 — M1 COMPLETE: device-signed x402 payment (latest, Claude Code)

Account A `39mPWD5wMdgQNw6LCxSfHDhSSjRA9EMoQrLYHDPjCyU8ZrgVi8` has the ESP32
key at credential 0/key 1 (tx ad987f1b…, 1-of-2 with wallet key 0). User-supplied
raw sign keys live only in `~/boop-secrets/` (A.signkey, A.export, B.signkey;
0600). B is the MAIN account `4U4g…YNMj` (user said disposable); used only as
x402 fee sponsor. Never commit these files.

Firmware now has `pay` (see firmware/README.md). Sender and 1 CCD cap are
hard-coded; last signed nonce persists in NVS `boop-pay-state` (currently 2).
`npm run x402:pay -- /dev/cu.usbmodem5D011208551` runs facilitator + 402
resource + device-signing client end to end; the user must press within 60 s.
`npm run testnet:tx -- HASH` reads a finalized outcome.

Proof: tx 54db5685be0db5c866bc2df665b52b071d7de3b52696094d8c3a021202b0aeea,
finalized height 51333594, 0.05 CCD A → main, sponsor fee 5.095712 CCD.
Evidence in docs/evidence/2026-11-27-x402-*.json and firmware/diagnostics.

Known limits to carry into M2+: not exclusive device custody; host holds A's
wallet key; device has no clock (expiry enforced by chain/facilitator);
sponsor = recipient; policy is firmware constants rather than a signed bundle.
Next: M2 owner/device binding and signed Merkle permission bundle; get a
dedicated sponsor account; then M3 real agent integration (agent framework
still unspecified by user).

### Open security findings on the `pay` firmware (automated review, November 27)

All three are valid. Each requires a compromised host plus a user press.
Status December 2 (branch `m2-device-hardening`): #2 and #3 fixed and flashed December 2; all 13 no-press checks pass (firmware/diagnostics/2026-12-02-pay-hardened.txt); live payment on the hardened firmware settled (tx 78f29dfb…35d7); #1 fixed December 2 with an on-device payee allowlist (label shown instead of truncated address). Nonce resync after the owner's wallet key advances the account by more than 16 still needs a physically confirmed path; today it needs NVS erase/reflash.
1. Truncated recipient on OLED (`To 4U4gvp..YNMj`): a host could grind a
   look-alike address. Fix: device payee allowlist (M2 bundle) and/or full
   address paging before a press counts.
2. Request swap: host can `cancel` + send a new `pay` milliseconds before the
   press; release-then-press already satisfied. Fix: minimum on-screen time
   (~2 s since last redraw) before release arms, lockout after cancel/replace.
3. Unbounded nonce, not displayed: approving nonce near 2^64 locks signing
   permanently; future-nonce signatures can be held (no device clock to bound
   expiry). Fix: accept only lastSignedNonce < n <= lastSignedNonce + small
   window, show nonce, physically confirmed reset path.

## December 2 — PR #1 merged; hardening branch (latest, Claude Code)

User merged PR #1 at `5e85be7` (it contains up to `09f86a3`). New branch
`m2-device-hardening` from origin/main; carried over the security-findings
commit. Firmware: `MIN_VIEW_MS` 2000 before a release arms approval,
`NONCE_WINDOW` 16, nonce shown on the payment screen. Both profiles build
(22,148 B RAM / 340,645 B flash). Flash failed: no /dev/cu.usbmodem* port.

Next with the board connected: flash SH1106; run
`npx tsx scripts/hardware-pay-cases.ts > cases.json` and
`.venv/bin/python scripts/hardware-pay-check.py PORT cases.json` (expects
nonce 3 pending, 2 reused, 19 and u64 max outside window); then a live
`npm run x402:pay -- PORT` press test (device nonce will be 3) to confirm a
press in the first 2 s is ignored and a later press signs. Then M2.

December 2 update: board reconnected; OLED initially undetected (no ACK on
any scan) until the user reseated wiring. Hardened firmware flashed with hash
verification; OLED ACK 0x3C and display_initialized=1; 13/13 no-press checks
pass (fixed two stale test cases that used spent nonce 2). Live `x402:pay`
attempt (nonce 3, code 1f500f5b) expired with zero button presses
registered: nothing signed, nonce 3 still unused. Next: rerun live payment
when the user is at the board; if presses still do not register, check the
GPIO4 button jumper to GND.

December 2 live retest PASSED: nonce 3, code ef903e00, one signature after the
user's press; facilitator settled tx
78f29dfb10d4af42c1adcbb9093eea52a103549c50245aae2dfb4d36578835d7, finalized
height 51548011, 0.05 CCD A → main, energy 635, sponsor fee 5.284432 CCD.
Device last signed nonce is now 3 (window accepts 4..19). The press counter
read 5 because of earlier presses since boot; only one signature was emitted.
The early-press (<2 s) rejection is in code but was not exercised physically.
Next: M2 (owner/device binding, signed Merkle permission bundle with payee
allowlist, which also fixes finding #1).

December 2 OLED UX fix (user report): after a press the screen showed
"Cancelled" (serial-pay.py's routine final `cancel` overwrote the signed
status), recipient and fee showed truncated addresses, and the idle screen
still said "SIGNING TEST / NO FUNDS WILL MOVE". Fixed: idle `cancel` is a
no-op (`BOOP_STATUS Idle`); internal failures use finishRequest; status after
signing "Approved. Sending"; payee allowlist with label "Boop demo API"
(rejects other recipients, closes finding #1); fee line "Fee 0 CCD,
sponsored"; new idle screen. Flashed; 15/15 no-press checks pass
(firmware/diagnostics/2026-12-02-pay-ux.txt). Device last nonce still 3.
Live payment to show the new screen awaits the user's go.

December 2 live UX retest PASSED: OLED showed nonce 4, "To: Boop demo API",
"Fee 0 CCD, sponsored", code ea3550d4; user pressed; device signed once; tx
1545faaaeb2bb178e6b340ed27635518fe1ac4e1a14ef697e4983035bbcc7677 finalized
at height 51548217 (0.05 CCD A → main, energy 635, sponsor fee 5.284432 CCD).
Device last signed nonce is now 4 (window 5..20); hardware-pay-cases.ts still
targets last nonce 3, so bump its nonces by one before the next no-press run.
Whether the final screen stayed on "Approved. Sending" is for the user to
confirm visually (serial shows no BOOP_STATUS after the signature).

December 2 "done" screen (user request): new display-only `pay-result`
command; x402-paid-request.ts reports paid (with tx hash) or failed through
the still-open serial bridge (serial-pay.py now waits up to 200 s on stdin
for one result line, so the port is not reopened). Accepted only once, only
for the digest just signed. OLED: "PAID nonce N" / "Done. Tx xxxxxxxx" /
"Reported by host". Flashed; 19/19 no-press checks pass
(firmware/diagnostics/2026-12-02-pay-result.txt). Live check pending (next
nonce 5).
Live "done" check PASSED: nonce 5, code c1dc3b3e; device signed once, host
reported settlement, device replied `BOOP_STATUS Paid 9a212d3b`. Tx
9a212d3b5fa6d5309c551d1ef30e53a639a31ea15d2e75e408771e506520a2e3 finalized
(independent read retained). Device last signed nonce is now 5 (window
6..21); bump hardware-pay-cases.ts nonces by one before the next run.
User visually confirmed the PAID / "Done. Tx 9a212d3b" / "Reported by host"
screen on December 2. PR #2 is complete and awaiting the user's merge; next
work is M2 (owner/device binding, signed daily permission bundle).

## December 2 — M2 complete (branch `m2-permission-bundle`, PR #3)

PR #2 was merged into `main`; the last notes commit was carried over. M2
implements the device-verified daily permission bundle:

- Protocol: `packages/protocol/src/bundle.ts` (binary leaves/envelope, Merkle
  proofs, golden vector). Seller: `packages/concordium/src/bundle-verify.ts`;
  commitment publish/check: `commitment.ts`; policy → bundle and constants:
  `bundle-file.ts`.
- Firmware: `bundle-begin/leaf/commit`, `bundle`; `pay` now takes an agent id
  first. Firmware payee allowlist removed (bundle holds payees). NVS namespace
  `boop-bundle` holds `active` (Bundle struct, format 1) and `spend` (epoch
  tagged).
- Host: `npm run bundle:activate -- PORT policies/demo-epoch-N.json`
  (on-chain binding check, device review + press, seller-equivalent verify,
  RegisterData commitment from 4U4g… with B.signkey, writes
  `docs/evidence/<date>-bundle-epoch-N.json`). `npm run x402:pay -- PORT
  BUNDLE.json AGENT` (seller checks the permission before settling; seller
  epoch state in gitignored `.seller-state.json`).
  `scripts/bundle-seller-check.ts OLD.json CURRENT.json` for seller negatives.

Live state after December 2: device active bundle **epoch 2** (expires
2026-12-02 08:37 UTC, budget 0.6 CCD, spent 0), last signed nonce **6**.
Bundle 2 expires today; the next activation must use epoch ≥ 3
(`policies/demo-epoch-2.json` with epoch bumped, or a new file) and issuedAt ≥
the active one. `hardware-bundle-cases.ts active` needs the current bundle
file and next nonce (7).

Evidence: epoch 1 commit `ed028e28…`, epoch 2 commit `bf341ec3…`, payment
`ceb99e6e…` (height 51549160), seller check 9/9, device no-press 42/42 and
49/49, restart persistence. The early-press rejection was exercised
physically (a press inside 2 s ignored, the next one signed).

Known limits: no device clock (lease enforced via tx expiry + displayed
date); renewal starts a fresh spend counter; the chain does not enforce which
bundle is current; 1-of-2 custody with the owner's wallet key; main account is
sponsor, publisher and payee; settlement result on OLED is host-reported.

Next: user reviews/merges PR #3; then M3 (agent process makes a real purchase
with its leaf; seller rejects out-of-scope), dedicated sponsor account.

## December 2 — M3 in progress (branch `m3-real-purchase`)

PR #3 merged. All M3 code is written and tested in software; **no M3 live or
hardware evidence exists yet**. Design and limits: `docs/ARCHITECTURE.md`
("Agent wallets, purchases and bundle v2"); commands: `docs/INTEGRATIONS.md`
("Agent purchase (M3)").

The board still runs M2 firmware (format 1, epoch 2 expired). After flashing,
format 1 is no longer active but epoch/issue time stay monotonic: next epoch is
3 or higher. Owner next nonce 7, device last signed 6.

Needed from the user: (1) board back on USB; (2) a throwaway testnet wallet
account for the agent, small balance, key in `~/boop-secrets/W.signkey`, address
in `config/testnet.json`; preferably another for the sponsor; (3) a public https
host for the Agent Card (repo is private); (4) approval to mint the badge with
`A.signkey`.

Then: flash sh1106; run `hardware-bundle-cases.ts pre 2 ISSUED_AT`; mint; card,
host, uri, wallet, check; write `policies/demo-epoch-3.json` with wallet and
badge; activate (press); active cases; `agent:topup` (press); `npm run seller`;
real purchase by headless Claude Code through MCP; refusals for expired agent,
wrong payee and over-cap; retain evidence in `docs/evidence/`.

`bundle-seller-check.ts` still expects a two-agent bundle (shopper, researcher).
Known for M4: a device-signed nonce whose transaction expires unused is refused
by the device afterwards.
Update: M3 firmware is now flashed (keys, epoch 2, nonce 6 kept; payments
blocked until a v2 bundle). OLED fails: SDA/GPIO8 is intermittently stuck LOW or
silent; user is rechecking the wiring. Next: restored OLED, then `pre` cases.
Update: OLED answers again (marginal wiring), M3 pre cases 60/60. Waiting on
the agent wallet account, mint approval and Agent Card host.
Update: badge #1632 minted, card published (gist) and anchored; owner next nonce
9. Only missing input: agent wallet account (0 balance is best, the device
top-up funds it), then `agent:register -- wallet 1632 researcher`.

Update: wallet `4jZQFt…K4wC` bound to #1632 (`e74156e9…`), key in `W.signkey`
(pasted in chat: keep only capped test funds there). Owner next nonce 10. Next:
with the user at the board, `npm run bundle:activate -- PORT
policies/demo-epoch-3.json` (press within 180 s), then `agent:topup` (press
within 60 s), purchase, refusals, and an expired attempt after the 1 hour lease.

Update: epoch 3 active until 11:54 UTC; purchases `d7d367e1…`, `26d1f201…` done
and refusals recorded. Left for M3: expired-agent run (after 11:54 UTC) and a
real device top-up, which needs the agent wallet below its 0.1 CCD cap (it was
pre-funded with 20,000 CCD; moving that out needs the user's approval).

Update: agent wallet emptied (`cd329cf7…`) and topped up by device press
(`58d54932…`), balance 0.1 CCD, owner next nonce 11. Only the expired-agent run
(after 11:54 UTC) is left for the M3 exit.

Update: M3 complete (superseded by the section at the top); evidence `docs/evidence/2026-12-02-agent-*`. Bundle epoch 3
has expired; the next activation is epoch >= 4. Owner next nonce 11, agent wallet
0.1 CCD (nonce 4). OLED wiring is marginal: check it before any press. Next: user
reviews and merges the M3 PR, then M4.

## Update 2026-12-05 (late)
Firmware with board-side renewal is flashed (see BUILD_LOG). Next: (1) user moves the cable to the board's **USB** port (not COM), opens http://boop.local, presses Renew, holds → first live epoch 5 publish from the board; (2) add `packages/concordium/src/board-bundle.ts` + supervisor poll of `http://boop.local/bundle.json`, verified with `verifyPresentedPermission` + `checkCommitment`, saved as `docs/evidence/<date>-bundle-epoch-N.json`; (3) docs (DEMO, TRUST: board signs one RegisterData per renewal, owner pays fee; clock from wallet-proxy Date, bounded to +180 days).
