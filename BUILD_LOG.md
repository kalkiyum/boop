# Boop build log

Append dated session entries here. This file records implementation history and decisions; `docs/MILESTONES.md` owns the detailed acceptance checklist, and `handover.md` owns the latest continuation instructions. Never include keys, seed phrases or credentials.

## Milestone baseline — November 24, 2026

| Milestone | Target | Status | Required evidence |
| --- | --- | --- | --- |
| M1 Foundation and integration proof | Day 1 | In progress | OLED/button, verified hardware signature, real testnet payment |
| M2 Daily permission bundle | Day 2 | Not started | Device-confirmed bundle and seller proof rejection tests |
| M3 One real purchase | Day 3 | Not started | Agent receives paid service; expired lease refused |
| M4 Device controlled spending | Day 4 | Not started | Actual signed settlement, physical veto, replay prevention |
| M5 Fleet view and evidence | Day 5 | Not started | Consistent UI/device/chain state and audit evidence |
| M6 Attack and recovery verification | Day 6 | Not started | Repeatable attack and restart/disconnect tests |
| M7 Reproducible demo and submission | Day 7 | Not started | Clean setup, video and submission package |

## November 24, 2026 — Foundation and continuity

### Confirmed inputs

- Product renamed from Leash to Boop.
- User has submitted the hackathon checkpoint.
- User has ESP32, OLED, physical button and speaker. Exact models/wiring are not yet known.
- Seven-day build scope accepted; testnet only, with voice, offline pools, wearables and vault deferred.
- Main checkout: `/Users/mac/Public/freelance/hackathon/boop`.
- Active linked worktree: `/Users/mac/.paradev/worktrees/boop/start-project-tell-understand-6f2ad749`.
- Shared origin: `git@kalki:kalkiyum/boop.git`; development branch: `plan-boop-build-6f2ad749`.
- User authorized pushing code and requested daily pushes and a Claude Code handover.

### Implemented

- Node 22 / TypeScript foundation, pinned dependency lockfile, CI checks, local demo.
- Permission validation, integer budget checks, four payment tiers, deterministic permission bytes.
- Twelve tests covering policy boundaries and Ed25519 permission tampering.
- Seven milestone checklists, architecture/security boundaries, integration research and hardware bring-up notes.
- Shared agent instructions, Claude entry point and handover document.

### Validation

- Foundation: `npm run check` passed; `npm test` passed all 12 tests; `npm run demo` produced expected six scenario classifications.
- TypeScript initially needed explicit Node types; fixed and revalidated.
- No hardware flash, hardware signing, testnet payment, registry registration or hosted application has occurred.
- CI configuration exists; a successful hosted CI run has not yet been verified.

### Decisions and remaining work

- Policy evaluation is classification only. Signature/proof verification, persistent reservations, replay protection and settlement enforcement are still required.
- Funded wallets remain spendable after lease expiry; renewals must cap balances rather than accumulate allowances.
- Device must validate transaction contents and bundle summaries; never sign an opaque host-provided digest.
- Next: identify hardware and account state, bring up OLED/button, verify device signature, then prove real device-signed settlement.
- Git delivery: foundation and continuity commit `9b19d4e` successfully pushed to `origin/plan-boop-build-6f2ad749`; upstream tracking configured. Type checking, all 12 tests and all six demo scenarios revalidated before committing. No merge into main.

## November 24, 2026 — Hardware inventory confirmed

- Recorded ESP32-S3 N16R8 (16 MB flash, 8 MB PSRAM), INMP441, MAX98357A, 4 Ω 3 W speaker and 1.3-inch 128×64 I2C OLED. User-listed subtotal: ₹1,377.
- Added `firmware/HARDWARE.md` with a proposed GPIO allocation, staged bring-up steps and official hardware references. Pin allocation remains conditional on actual board layout.
- Updated README, M1 checklist, integration notes and handover. M1 remains in progress; no firmware built/flashed or physical tests performed.
- Unresolved: exact board revision/pin labels, SH1106 versus SSD1306, external button wiring and USB serial device. The microphone is available but voice remains out of MVP scope.
- Validation: documentation diff reviewed; no executable code changed. No repeat protocol tests needed for this inventory-only update.
- Next: get board/OLED photos or product links, connect bare ESP32 over USB, then confirm wiring and begin OLED/button firmware.
- Delivery: commit and push this inventory update on the existing development branch; verify final delivery using Git history/remote.

## November 24, 2026 — OLED and tactile button firmware

- User reconfirmed ESP32-S3 N16R8 and all listed hardware, including tactile buttons and jumper wires. Proceed on that specification; no repeated board photo/purchase confirmation needed.
- Added `firmware/src/main.cpp`: I2C OLED scan, labeled test payment, debounced button counter, held-at-boot handling and native USB memory/heartbeat diagnostics. No signing or settlement implemented.
- Added pinned PlatformIO environments for SH1106 and SSD1306, 16 MB flash and octal PSRAM configuration. Firmware CI builds both profiles. Updated wiring, upload steps, milestone checklist and handover.
- Validation: both `boop-sh1106` and `boop-ssd1306` compiled successfully. Each uses 20,428 bytes static RAM and 293,169 bytes application flash. SH1106 bootloader image header independently verified to encode 16 MB flash. `git diff --check` passed. Existing TypeScript code unchanged.
- Device enumeration found only Bluetooth ports; no ESP32 USB device was available. No upload, physical OLED/button test, memory measurement or secure signing claim is made. M1 remains in progress.
- Next user action: wire OLED 3V3/GND/SDA=GPIO8/SCL=GPIO9 and button GPIO4-to-GND with power disconnected, then connect native USB. Identify actual serial port, flash chosen display profile and record physical results.
- Delivery: commit/push this firmware increment on `plan-boop-build-6f2ad749`; Git history is authoritative for delivery state.

## November 24, 2026 — End of day and tomorrow's queue

- User requested deferring all remaining work until tomorrow, November 25. Implementation stopped after firmware commit `99fd797`.
- Saved tomorrow's ordered queue in `handover.md`: connect/wire hardware, flash and validate OLED/button/memory, implement hardware signing, then testnet integration. M2 follows M1 acceptance; later milestones remain queued.
- Current evidence: 12 protocol tests passed and both firmware profiles compiled. No hardware flash or physical test performed. No additional tests required for this documentation-only update.
- No unattended task or reminder scheduled. Next session begins when the user resumes. Daily push routine remains in effect.

## November 25, 2026 — First physical firmware upload

- User resumed and authorized flashing the connected ESP32. Uploaded `boop-sh1106` through `/dev/cu.usbmodem5D011208551` (USB bridge 1A86:55D3).
- Validation: PlatformIO upload SUCCESS; esptool detected ESP32-S3 revision v0.2 with embedded 8 MB PSRAM, verified hashes for every written segment, then reset the board. Application size unchanged: 293,169 bytes.
- Runtime flash/PSRAM diagnostics, I2C discovery, readable screen and button behavior are not yet verified. Current firmware uses native USB CDC, while the connected cable is on the USB-to-serial bridge.
- Asked user to move cable to native USB/OTG and report screen/button behavior. M1 remains incomplete. No key generation, signatures or payments.
- Next: capture native USB diagnostics and complete physical acceptance checks; try SSD1306 only if needed after checking wiring/address.
- Delivery: documentation update on `plan-boop-build-6f2ad749`; verify delivery through Git history and remote HEAD.

## November 25, 2026 — Blank OLED diagnosis

- User reported blank OLED. Verified boot from flash; added diagnostics on UART0 as well as connected native USB, avoiding dependence on moving cables.
- Both display profiles compile. Updated SH1106 upload passed all hash checks. Runtime: flash=16777216 bytes, PSRAM heap=8386279 bytes, regular heartbeat, five button events. No I2C devices acknowledged; OLED remains disabled. This does not prove deliberate single-press/hold behavior or working display.
- Asked user to disconnect power and recheck OLED VCC=3V3, GND, SDA=GPIO8, SCL=GPIO9, then reconnect. Driver swap deferred until I2C acknowledgment exists.
- Local Arduino implementation confirms getPsramSize returns usable heap. Existing exact 8 MB equality warning is overly strict; correct next firmware update. Physical PSRAM was identified as 8 MB by esptool.
- Next: repeat scan after wiring correction, validate screen/button behavior, correct memory diagnostic. No settlement/signing changes. Commit/push current development branch after diff review.

## November 25, 2026 — Detailed I2C diagnosis and initialization fix

- User confirmed COM connection and requested pin diagnostics. Added GPIO8/9 idle sampling, address-only scans at 100 kHz/10 kHz with normal/reversed assignments, and serial `d` repeat. Unrelated GPIOs are not driven.
- OLED now ACKs at 0x3C on SDA8/SCL9 at both speeds, no timeouts; both idle lines HIGH 100/100 samples. Reversed mapping gets no ACK. Earlier no-device condition changed; physical cause is unknown.
- Found runtime hang in oled.begin after a successful scan. Local U8g2 GPIO setup runs before Wire.begin; releasing the previously initialized Wire bus before oled.begin resolved the hang. Initialization, first-frame submission and heartbeats now complete on physical hardware. SH1106 upload verified.
- Fixed misleading exact-8-MB PSRAM warning: getPsramSize reports usable heap; observed 8386279 bytes, physical esptool detection 8 MB. Flash reports 16777216 bytes.
- Saved actual serial capture in firmware/diagnostics/2026-11-25-oled.txt. Visual display confirmation and deliberate button/hold tests remain pending; user asked via chat. No signatures/payments.
- Validation: SH1106 build/upload/runtime checked; rebuild SSD1306 and diff review before commit. Next: visual confirmation, button acceptance, then hardware signing.

## November 25, 2026 — User confirms working OLED

- User reported: “I tested screen is working now.” Marked visible OLED output accepted with the current SH1106 profile, following firmware fix f3ef33b.
- Retain SDA=GPIO8, SCL=GPIO9, address 0x3C and current COM connection. No firmware changes or reflash needed.
- Button single-press, hold/release and held-at-boot acceptance remain pending. M1 is not complete; hardware signing and testnet proof are still outstanding.
- Validation: documentation-only update, diff reviewed; existing hardware/runtime evidence retained. Next action: user tests counter with individual presses and a sustained hold.

## November 25, 2026 — Button acceptance confirmed

- User answered “Yes, it is working now” after the three-step single-press, three-second hold and release/repress test. Recorded these basic button checks as passed, along with demo request display and physical button input.
- Held-at-boot and absent-OLED edge checks were not part of that user test and remain unverified. M1 remains in progress; no hardware signature or testnet payment yet.
- Documentation-only change; diff checked. No firmware change/reflash needed. Next implementation: device-held signing with physical approval and host verification; preserve current working wiring/profile.

## Future session entry template

Copy this structure for the next session; leave earlier entries intact.

```text
Date and session:
Milestone and status:
Changes:
Validation and evidence:
Decisions:
Blockers or user inputs:
Next action:
Git branch and delivery status (verify with Git):
```

## November 25, 2026 — Device-held demo signing implemented and flashed

- Added pinned Crypto 0.4.0 Ed25519, device-generated test seed in NVS, public-only key export, fixed domain-separated demo message, bounded per-port serial parsing, fresh-release/press gating, busy rejection, cancel and 60-second expiry. Preserved working OLED initialization/wiring. No generic digest signing, funds, payment keys or eFuse changes.
- Added Python serial transport and `npm run hardware:demo`, Node verifier with optional public-key pin, tamper/encoding tests and a retained hardware signature regression vector. Firmware README documents protocol, entropy sources, limits and exact usage.
- Validation: Node 22 npm ci/check/test/demo; 15 tests pass, six policy scenarios unchanged. Both display profiles build (21,324 static RAM / 334,785 application bytes). SH1106 uploaded successfully with hash verification.
- Physical serial evidence: malformed and uppercase challenges, embedded NUL, overflow, opaque sign command and busy replacement rejected; cancel works. Two unattended expiry attempts received button-triggered signatures and therefore FAILED the no-approval test. The second log includes button count=3 followed by signature. Do not reinterpret this as an unattended test pass. Asked user whether they pressed; response still pending.
- Captured signature independently verifies under exported device public key; changed challenge fails. Public proof at firmware/diagnostics/2026-11-25-signing-proof.json. Device reset preserves public key 304b4049f2421ad378b140e1ae1e2e504592bf62556cb0979aa9237aa083361b. This is a public test identity, never a funded account. No private material recorded.
- Device left reset/idle with no pending request and no open serial session. M1 remains in progress: deliberate visible-request approval, untouched expiry, held-at-boot/display-disconnect edge checks and actual testnet integration remain.
- Next: resolve whether observed button events were intentional; if not, diagnose GPIO4. Then repeat physical acceptance. Testnet account/agent framework public details remain needed. Commit/push current development branch after diff review; remote HEAD verification is authoritative.

## November 25, 2026 — Intentional presses confirmed; untouched expiry passes

- User confirmed the presses during both earlier interrupted runs were theirs. Recorded this clarification without rewriting historical failed-run evidence. Matching OLED request content was not explicitly confirmed and remains a separate acceptance item.
- Re-ran physical serial boundary checks with instructions to leave the button untouched. The 60-second request expired without a signature. Malformed challenge, uppercase input, embedded NUL, oversized line, opaque sign command, busy replacement and cancellation checks passed. Public key stayed identical after hardware reset.
- Retained complete output in firmware/diagnostics/2026-11-25-signing-expiry-pass.txt; updated milestone checklist, public proof provenance and handover. No firmware or executable source changed; diff checked. Existing 15-test/build results remain applicable.
- Device reset and serial session closed. Next: matching-display approval, remaining held-button/missing-display edge checks, then testnet integration. M1 remains incomplete; no funds moved. Commit and push this evidence update on plan-boop-build-6f2ad749 and verify remote HEAD.

## November 25, 2026 — PR opened and testnet node access verified

- Opened https://github.com/kalkiyum/boop/pull/1 targeting main. Repository only had the development branch, so created main at original empty initial commit d1c6cc2. No merge or default-branch change. Prior hosted GitHub checks passed.
- Pinned Concordium SDK 12.0.3; added read-only TLS node/account CLI and full-genesis testnet gate. Live query reports expected network, protocol 10, finalized height 51246015; saved public evidence under docs/evidence. No transaction submitted or private keys loaded.
- Validation: Node 22 npm ci/check/test/demo pass, 16 tests. Firmware unchanged; previous dual builds and hardware evidence remain applicable. Dependency audit reports two moderate findings via SDK uuid dependency; documented without forced downgrade.
- Updated stale README/handover hardware status and split M1 node access from pending account/registry gates. Public user account and agent framework details requested, still pending. Remaining physical matching-display/held-button/missing-display checks remain open.
- User requested auto-compaction; local configuration already has a 300000-token automatic compaction threshold. Read official OpenAI configuration documentation; no setting change or claim of live runtime reconfiguration.
- Next: public account check/onboarding, device payment-key enrollment design and real transaction encoding, then settlement/registry proof. Push current branch and update PR description to include node preflight; verify remote HEAD.

## November 27, 2026 — Funded user testnet account verified

- User supplied public address 4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj. Ran the existing read-only testnet CLI successfully against the pinned-genesis TLS node.
- Finalized height 51331422: balance 20000000000 microCCD (20,000 test CCD), next nonce 1. Captured public evidence in docs/evidence/2026-11-27-testnet-account.json; timestamp is UTC, filename uses India session date.
- Marked account existence/funding gate passed; registry and payment gates remain open. A public read does not prove account control or bind the browser-wallet account to the device. No transactions, key changes or private-key access.
- Updated milestones, integration notes and handover. Validation: successful live CLI exit and diff check; executable code/firmware unchanged, so no repeated build/unit run.
- Next: remaining physical acceptance, device payment-key enrollment design and exact transaction validation, then real testnet settlement/paid-request proof. Commit/push evidence on existing development branch feeding PR #1; verify remote HEAD.

## November 27, 2026 — Separate payment candidate and hardware reconnection

- Detected the reconnected ESP32 on the existing COM port. Added an isolated
  testnet candidate key in boop-pay-test NVS and public-only payment-key command;
  demo identity preserved, temporary candidate seed wiped, no payment signer.
- Both OLED profiles built (21,356 RAM / 335,189 application bytes). SH1106
  uploaded with segment hash verification. Physical public-key test observed
  reset, stable distinct identities, OLED 0x3C ACK and rejection of unsupported
  payment-sign/export/malformed commands. Retained public JSON evidence.
- Node22 npm ci/check/test/demo pass: 16 tests. Known two moderate SDK transitive
  audit findings unchanged. New hardware acceptance script completed successfully.
- Corrected enrollment assumption using official Concordium docs: keys alone
  do not create accounts; identity credential/key enrollment is required. Added
  DEVICE_ENROLLMENT.md with wallet support, thresholds, owner confirmation and
  finalized binding gates. Wallet application clarification requested, pending.
- No funds, account-key changes, private exports or payment signatures. Display
  visibility after reflash and prior physical edge checks remain pending. M1
  remains incomplete. Next: verified wallet enrollment flow, then device
  transaction validation/signing. Update PR #1 via current branch commit/push.

## November 27, 2026 — Browser wallet connection diagnostic

- User confirmed browser extension. Inspected official source at pinned commit
  4b9868b188206e7171a53ce2142d154d3beba1ea. Public API does not explicitly list
  UpdateCredentialKeys; generic SDK delegation suggests possible runtime support,
  still unverified in installed wallet. Recorded exact source links and limits.
- Added loopback-only wallet:check page for connection, pinned-genesis and expected
  account checking. No signing/payment/account-change endpoint; wallet changes
  clear results. Left server at http://127.0.0.1:8787 for user interaction.
- Validation: Node22 check/test/demo pass, 18 tests including mocked provider
  rejection/invalidation. JS syntax and live static route/CSP/POST tests pass.
  Fetch Host-override assertion failed; raw HTTP test confirmed 403 rejection.
  No actual extension interaction claimed. Firmware unchanged.
- Next user action: open page in extension browser, select Testnet, connect,
  return public result and installed extension version. Enrollment still pending;
  no device/account control change or funds moved. Updated milestone/handover;
  commit/push current development branch feeding PR #1.

## November 27, 2026 — Fix browser API detection

- User screenshot showed wallet open but checker missing its API. Inspected only
  installed public extension manifests/code (2.12.2), no wallet storage/secrets.
- Reproduced with actual public inject.js in isolated headless Chrome profiles:
  original CSP gives PROVIDER_MISSING, wasm-unsafe-eval gives PROVIDER_READY.
  Retained public bundle hash and results in docs/evidence/2026-11-27-wallet-csp.json.
- Allowed WebAssembly compilation in script-src while retaining the prohibition
  on general unsafe-eval; added a bounded initialization-event wait with listener
  cleanup and actionable site-access error. No transaction code added.
- Node22 check/test/demo pass (19 tests, including delayed injection). Live server
  returns corrected CSP. Restarted checker on 127.0.0.1:8787; stopped scratch
  probe server. Actual wallet connection still needs user reload and confirmation.
- Next: user refreshes page and connects; then continue enrollment investigation.
  Updated continuity files; commit/push fix to current branch/PR #1.

## November 27, 2026 — Live wallet connection and account key check

- User supplied the successful browser connection report. It shows the pinned
  testnet genesis and expected funded account. Retained the report and checked
  off the browser connection gate. Device enrollment and settlement stay open.
- Extended the existing read-only testnet command to compare a supplied public
  key against finalized account credentials. At block height 51332164, the
  20,000 test CCD account contained one wallet key at credential 0/key 0 with
  both thresholds set to 1. The ESP32 key was absent. Public evidence retained.
- Confirmed release 2.12.2 pins SDK 12.0.2. An offline payload round trip with that
  SDK preserved the new key values but dropped the credential count. Fee
  calculation threw until the count was restored. Release source shows the
  prompt uses that calculation and renders the keys object as `[object Object]`.
  This blocks using that wallet prompt for device enrollment. No key change,
  wallet signature or transaction was requested.
- Node 22 npm ci/check/test/demo passed (19 tests). Validated live absent and
  present comparisons using the device candidate and known wallet public key
  respectively. Malformed key input was rejected. Firmware unchanged.
- Next: finish the physical OLED matching check and find a reviewable
  enrollment flow for a separate testnet account. Updated milestone and
  handover. Commit and push to the development branch feeding PR #1.

## November 27, 2026 — Physical signing challenge after reconnection

- User confirmed the board was connected. Verified that the COM bridge was
  present and ran the signing demo with the recorded ESP32 public key pinned.
- Sent the user challenge code `bbcd715f` with the expected OLED amount and
  recipient. The device returned a valid signature and the host rejected a
  changed challenge. Retained the public proof. Visual confirmation is pending,
  so the matching-display gate stays open.
- Node 22 clean install, type check, 19 tests and policy demo passed. Firmware
  unchanged and serial port released. This challenge did not submit a payment.
- Next: capture the user's OLED confirmation and coordinate the held-button and
  missing-display checks. Update the development branch feeding PR #1.

## November 27, 2026 — OLED visual acceptance and held-button test

- User confirmed matching OLED text before pressing for challenge `bbcd715f`.
  Closed that acceptance item and updated the retained signature proof.
- Prompted the user to hold GPIO4 and reset the board when the hold began.
  Challenge `70c3161f` stayed pending with two zero-press heartbeats. After the
  release instruction, the board counted one press and signed. Verified the
  signature against the pinned public key and rejected a changed challenge.
  Retained the raw serial trace. Await user confirmation of the hold through
  reset and request arrival before closing the held-button gate.
- Node 22 type check, 19 tests and the policy demo passed. Firmware unchanged.
  Serial port released. No transaction submitted.
- Next: capture the hold confirmation, then check that the missing OLED blocks
  signing. Updated handover and milestone checklist for PR #1.

## November 27, 2026 — Held-button acceptance confirmed

- User confirmed holding GPIO4 through reboot until the release prompt, then
  releasing and pressing once again. The earlier `70c3161f` serial trace and
  verified signature support closing the held-button item.
- Reviewed the checklist and kept M1 in progress. Remaining checks are missing
  OLED, device key enrollment, testnet registry and finalized paid request.
- Documentation only. Reviewed the diff and the retained serial trace. Next
  test is a demo request with the OLED disconnected, then restore the wiring.

## November 27, 2026 — Testnet registry proof and sponsored CCD wire vector

- Confirmed official testnet contracts CIS-8004 `<12802,0>` and CIS-8
  `<12801,0>`. Added `npm run testnet:check -- --registry` to compare names,
  module references and directly supported standards at one finalized block.
  Live proof passed at height 51332536 and closes the registry deployment gate.
- Verified the x402 v2 exact scheme uses native CCD in a V1 sponsored transfer.
  Added an offline SDK vector for the transaction header, payload and digest.
  The default x402 facilitator capability endpoint advertised no Concordium
  network. A testnet fee payer and facilitator are still needed.
- Node 22 npm ci, check, 20 tests, policy demo, live registry check and invalid
  registry argument rejection passed. Firmware unchanged. No transaction
  submitted and no account changed. Updated checklist and handover for PR #1.
- Prepared the disconnected OLED serial check and asked for the two signal
  jumpers to be removed with USB unplugged. Run the check after the user
  confirms. Milestone 1 also needs separate device enrollment and a finalized
  paid request.

## November 27, 2026 — Missing OLED blocks signing (Claude Code takeover)

- Codex reached its usage limit after the user confirmed the OLED SDA/SCL
  jumpers were removed. Claude Code resumed from repository state on
  `plan-boop-build-6f2ad749` at `559f92e`; PR #1 CI (protocol, firmware) green.
- Ran the bounded harness, now kept as `scripts/hardware-oled-check.py`, in
  `missing` mode with the pinned demo key. Fresh POWERON boot; all four scans
  (SDA8/SCL9 and reversed, 100 kHz and 10 kHz) returned ACK=0 NACK=112;
  `display_initialized=0`. A fresh demo request returned `BOOP_ERROR unavailable`
  with no pending request or signature; demo key unchanged. Trace:
  `firmware/diagnostics/2026-11-27-oled-missing.txt`. Closed the M1 item.
- Firmware unchanged; no transaction submitted, no account changed.
- Next: user unplugs USB and restores SDA→GPIO8, SCL→GPIO9; run `restored` mode
  and confirm visible OLED output. Then separate-account device enrollment and a
  finalized paid request remain for M1.
- Restored wiring: user reconnected SDA→GPIO8 and SCL→GPIO9 with USB unplugged.
  `restored` mode passed: ACK at 0x3C on SDA8/SCL9 at 100 kHz and 10 kHz, none
  on reversed pins, OLED init and first frame returned, `display_initialized=1`,
  demo key unchanged. Trace `firmware/diagnostics/2026-11-27-oled-restored.txt`.
  Visible output awaits user confirmation.

## November 27, 2026 — Device key enrollment tool and x402 facilitator plan

- User approved exporting keys of throwaway testnet accounts only, to work
  around wallet 2.12.2's broken key update and to run a local x402 sponsor.
- Added `packages/concordium/src/enrollment.ts` and `npm run enroll:device`:
  pinned device key, protected main account, export key self-check, on-chain
  layout check, 1-of-2 plan (wallet key 0 + device key 1), dry-run review with
  confirmation code, finalized re-read after submit. SDK 12.0.3's new builder
  rejects UpdateCredentialKeys, so the legacy format is used.
- Five new offline tests (25 total) pass on Node 22 with type check. Negative
  CLI runs (main account, wrong device key, missing code) and a live dry run
  against a nonexistent account failed closed. No account changed.
- Inspected `@x402/concordium@2.32.0` via isolated `npm pack`: it provides the
  facilitator/server/client for sponsored CCD. Not installed yet.
- Next: user creates and funds throwaway accounts A (device) and B (sponsor)
  via the faucet and exports their keys outside the repo; then dry-run and
  submit enrollment, followed by ESP32 sponsored-transfer signing.

## November 27, 2026 — Device key enrolled on testnet

- User confirmed the OLED shows text after restoring SDA/SCL.
- User pasted raw sign keys for two accounts. Stored in `~/boop-secrets/`
  (0700/0600, outside repo). Official wallet-proxy `keyAccounts` lookup by
  public key: A = `39mPWD5…ZrgVi8` (new, 20,000 test CCD from faucet);
  B = the main account `4U4g…YNMj`, not a new account. User stated B is
  disposable; it will be used only as the x402 fee sponsor, never enrolled.
- Reconfirmed the live device payment key over USB (`hardware-keys.py`).
- Enrollment dry run (code `fd73723f`), then submit: tx
  `ad987f1bb0e7d9e509b603a26156d8376c528c4bb4a33a11f0c96829171d49f1`
  finalized with outcome success. Independent `testnet:check` at height
  51333386: credential 0 = {0: wallet f287…, 1: device fce2…}, threshold 1,
  next nonce 2, balance 19,992.143777 CCD. Closed the M1 enrollment item.
- Next: ESP32 sponsored-transfer signing, local x402 facilitator and a paid
  request.

## November 27, 2026 — Milestone 1 complete: device-signed x402 payment on testnet

- Firmware: added the `pay` command. Hard-coded enrolled sender, 1 CCD cap,
  persisted monotonic nonce, on-device V1 sponsored-transfer reconstruction
  (energy 635), Base58Check display of recipient and fee payer, fresh-press
  approval, seed loaded only while signing. Command buffer raised to 320.
  Both profiles build (22,148 B RAM / 340,605 B flash); SH1106 flashed with
  hash verification.
- No-press hardware checks all passed: the device digest equals the SDK digest,
  addresses decode correctly, and wrong sender, amount limits, leading zeros, reused nonce,
  extra field, self-reference and old `payment-sign` are rejected, with no signature.
- Installed `@x402/core` and `@x402/concordium` 2.32.0 (exact pins).
  `npm run x402:pay` runs the official facilitator locally (sponsor key from
  `~/boop-secrets/B.signkey`, the main account), a local 402 resource and a
  client whose sender signature comes only from the ESP32. The host checks the
  device digest and decoded accounts match before prompting, and verifies the
  returned signature.
- Live run: user pressed after matching the OLED (code `d19e8475`). Facilitator
  verified, sponsored and settled tx
  `54db5685be0db5c866bc2df665b52b071d7de3b52696094d8c3a021202b0aeea`; resource
  returned 200 with the report. Independent `npm run testnet:tx` at finalized
  height 51333594: sender A, 50,000 microCCD to the main account, energy 635,
  sponsor paid 5.095712 CCD. Explorer:
  https://ccdexplorer.io/testnet/transaction/54db5685be0db5c866bc2df665b52b071d7de3b52696094d8c3a021202b0aeea
- M1 exit criteria met. Limits: 1-of-2 custody (wallet key still on account
  A and on this host), sender/cap hard-coded in firmware, no device clock,
  sponsor = recipient = main account. Next: M2 bundle work.
- Automated security review of `09f86a3` flagged truncated recipient display,
  request swap before press, and unbounded/hidden nonce in the `pay` command.
  All judged valid (each requires a compromised host and a user press);
  recorded with fixes in handover.md. Firmware unchanged so far.

## December 2, 2026 — Post-merge hardening branch

- PR #1 merged by the user (`5e85be7`). Created `m2-device-hardening` from
  origin/main and cherry-picked the unmerged security-findings commit.
- Fixed review findings #2 and #3 in firmware: 2-second minimum on-screen
  time before a release arms approval (cancel + new request restarts it), and
  a nonce window of last signed + 16 with the nonce shown on the OLED. Added
  window and reuse cases to `scripts/hardware-pay-cases.ts`.
- Both firmware profiles build. Upload failed because the board is not
  connected (no USB serial port), so nothing is verified on hardware yet. Finding #1
  (truncated recipient) is planned through the M2 payee allowlist.
- Board reconnected. OLED undetected until wiring was reseated. Hardened
  firmware flashed (hash verified); 13/13 no-press payment checks pass,
  including nonce reuse (2) and window (19, u64 max). Fixed two test cases
  that used the now-spent nonce 2. Live payment attempt expired with no
  button press registered; nothing signed and nonce 3 unused. Live press test
  still pending.
- Live retest passed on hardened firmware: OLED showed nonce 3, user pressed,
  device signed once; tx
  `78f29dfb10d4af42c1adcbb9093eea52a103549c50245aae2dfb4d36578835d7`
  finalized at height 51548011 (0.05 CCD, energy 635, sponsor fee
  5.284432 CCD). Independent `testnet:tx` read retained. Early-press
  rejection not physically exercised.
- User reported confusing OLED output: "Cancelled" after a successful press,
  and truncated addresses for recipient and fee. Root cause of the first: the
  host bridge's routine final `cancel` overwrote the signed status. Fixed in
  firmware: idle cancel is a no-op, post-sign status "Approved. Sending",
  on-device payee allowlist with label "Boop demo API" (closes review
  finding #1), fee line "Fee 0 CCD, sponsored", new idle screen. Flashed;
  15/15 no-press checks pass including `payee_not_allowed` and idle cancel.
- Live payment on the new OLED layout settled: nonce 4, payee label and
  sponsored fee line shown; tx
  `1545faaaeb2bb178e6b340ed27635518fe1ac4e1a14ef697e4983035bbcc7677`
  finalized at height 51548217. Independent `testnet:tx` read retained.
- Added host-reported settlement result on the OLED (`pay-result`), labelled
  "Reported by host" because the device cannot verify the chain. Bridge keeps
  the port open after signing to relay it. Test cases moved to last nonce 4;
  19/19 no-press checks pass. Live check pending.
- Live check of the result screen passed: nonce 5 signed after the user's
  press, settlement reported back, device answered `BOOP_STATUS Paid
  9a212d3b`; tx `9a212d3b5fa6d5309c551d1ef30e53a639a31ea15d2e75e408771e506520a2e3`
  finalized, independent read retained.
- User visually confirmed the PAID result screen. PR #2 ready for merge; next M2.

## 2026-12-02 — M2 daily permission bundle (PR #3)

- PR #2 merged into `main`; new branch `m2-permission-bundle`.
- Added binary Merkle bundle v1 (protocol + firmware), golden vector checked
  with an independent Python implementation. Device recomputes the root,
  reviews every limit/payee address on the OLED and signs the envelope as a
  Concordium account message after a press; sellers verify against the
  owner's on-chain keys (owner/device binding). Payments checked against the
  agent leaf, budgets and lease (tx expiry ≤ bundle expiry). Firmware payee
  allowlist moved into the bundle.
- Validation: `npm run check`, `npm test` 34 pass; both firmware envs build
  (24.8 KB RAM, 351 KB flash); no-press device cases 42/42 (no bundle) and
  49/49 (epoch 2 active).
- Live (three presses): epoch 1 activated, commitment `ed028e28…`; x402 paid
  request by `researcher` settled `ceb99e6e…` (height 51549160, seller scope
  ok, independent read retained); epoch 2 renewal, commitment `bf341ec3…`.
  After esptool hard reset the device kept epoch 2 / nonce 6 and refused
  epochs 1 and 2. Seller check on real bundles 9/9 (superseded, modified
  proof/leaf, expired, wrong signature rejected; commitments verified).
- Fixed during the run: serial-bundle.py treated the idle `cancel` reply as a
  refusal (no signature, retried); first payment attempt expired without a
  press (user not yet at the prompt; retried). Bundle evidence filenames now
  use the local date.
- M2 marked complete in docs/MILESTONES.md. Next: M3.

## 2026-12-02 — M3 host and firmware code (branch `m3-real-purchase`)

- PR #3 merged; branch from `main` `71f1695`.
- Bundle v2 (wallet, badge, wallet cap per agent) in protocol and firmware;
  golden vector recomputed independently in Python. Firmware `fund` command.
- Added CIS-8004 badge/Agent Card verifier (layouts checked against live
  registry records and the registry service's own builders), durable JSON
  state, top-up planner/reconciler, paid seller, agent client, MCP server,
  registration tool. `x402-paid-request.ts` now pays the shared seller.
- A `setAgentURI` encoding slip (missing option tag) was caught against the
  captured registry vector and fixed before use.
- Validation: `npm run check`; `npm test` 49 pass (purchase tests use real HTTP
  with software chain/facilitator/device stand-ins: not settlement proof); demo
  ok; sh1106 and ssd1306 build. Live: seller returned a 402 offer, `mint`
  simulated successfully on testnet (not submitted), MCP handshake and refusal
  of an undecodable (v1) bundle. Nothing signed, submitted, flashed or spent.
- Dependency: `@modelcontextprotocol/sdk` 1.32.2 pinned. npm audit: 3 moderate,
  all the known SDK uuid chain.
- Decisions: existing agent = Claude Code headless through MCP. The owner's
  exported key was approved for enrollment, so minting with it waits for the
  user.
- Blockers: the ESP32 is not visible on USB (upload failed before writing);
  agent wallet account; Agent Card host (repository is private).
- Security review of the M3 commit: fixed a budget release on a seller-named
  failed hash, and receipts not bound to the request (now: memo match, hash not
  already counted, request id never signed twice). Two hostile-seller tests
  added, 51 tests pass; both fail on the previous code. The node's memo form is
  read from SDK source and still needs the first live payment to confirm it.
- Board back on USB; M3 firmware (bundle v2) flashed to sh1106, hashes verified.
  Boot: keys kept, epoch 2 and nonce 6 kept, old bundle refused ("No usable
  bundle (newest epoch=2)"). OLED does not work: across five resets GPIO8 (SDA)
  alternates between stuck LOW (four) and HIGH with no ACK (one). GPIO9 and the
  button read normal. Consistent with an intermittent wiring fault; cause not
  yet proven. Capture: `firmware/diagnostics/2026-12-02-oled-intermittent.txt`
  (four of the five). Device cases wait for the display.
- OLED recovered: after the user's rewiring, seven resets gave no ACK on six,
  then 0x3C; the next five plus one later reset were all good
  (`2026-12-02-oled-recovered.txt`). Connection treated as marginal.
- M3 firmware no-press device cases: 60/60
  (`2026-12-02-bundle-v2-pre.txt`). A first run was 58/60 from a test-data bug
  (fake wallet repeated the agent id, so a replace hit the id); device behavior
  was correct, test fixed. 51 host tests pass.
- User approved minting with `A.signkey` (and the two follow-up updates) and a
  public gist for the card. Minted CIS-8004 agent **#1632** (`27b594b2…`),
  published the card at a revision-pinned gist URL, anchored URL and hash
  (`6eb4fb57…`). Live seller-side check: ok; wrong owner, wrong wallet, tampered
  card and another agent's token all refused (`2026-12-02-agent-card-check.txt`).
  Owner next nonce 9 (device last signed 6, window up to 22).
- User suggested reusing the two existing accounts for the agent wallet. Not
  possible without giving the agent the owner's key or the main funded account:
  owner, agent wallet and seller must be three different accounts. One new
  account is still needed.
- User supplied the agent wallet key in chat (throwaway testnet account). Saved
  outside the repo as `W.signkey` (0600), not committed; `*.signkey` is now in
  `.gitignore`. The key is therefore in a chat transcript: never fund this
  account beyond the wallet cap. Its address `4jZQFt…K4wC` was found from the
  public key with Concordium's testnet wallet proxy.
- Bound that wallet to agent #1632 (`e74156e9…`); finalized check ok with the new
  wallet (`2026-12-02-agent-identity-bound.json`). Owner next nonce 10.
- Epoch 3 activation (`policies/demo-epoch-3.json`, 1 hour, day and wallet cap
  0.1 CCD) reached the device: leaf accepted, 4 pages, envelope hash matched the
  host. No press in 180 s, so it expired without a signature; nothing published.
- Epoch 3 attempt 2: one press was seen, but the OLED stopped acknowledging while
  the request was pending, so the device cancelled it ("Display unavailable") and
  signed nothing; nothing published. After a reset: both I2C lines HIGH, no ACK.
  Wiring fault again (`firmware/diagnostics/2026-12-02-oled-lost-during-approval.txt`).
- After rewiring: five good resets in a row, then epoch 3 approved on the device
  (an early press was ignored because not every page had been shown).
  Commitment `6bcca9be…`. 69/69 active no-press device cases.
- Top-up planned 0: the new wallet was pre-funded with 20,000 test CCD, above its
  0.1 CCD cap. Until it is emptied the wallet cap does not bound this agent.
- First live purchase (`d7d367e1…`) settled, but the seller answered
  `settlement_unknown`: the SDK's getAccountTransactionHash omits the block item
  prefix, so the precomputed hash never appears on chain. The agent did not pay
  again and kept the amount counted. Fixed with `blockItemHash` (seller and
  top-up), regression test uses that transaction. One manual step: the wrong hash
  in the local seller ledger was replaced with the proven one; the agent's retry
  then received the report with no second payment.
- Second purchase clean (`26d1f201…`). Memo confirmed as unprefixed hex. Third
  refused (`daily_cap`). `scripts/agent-refusals.ts`: hostile seller and hostile
  agent cases all refused; wallet nonce and balance unchanged. 52 host tests.
- Limit: the headless agent runs in this repo, so it also reads CLAUDE.md as
  context; it had no tools other than Boop's.
- User approved moving the pre-funded 19,999.9 CCD to the main account
  (`cd329cf7…`). Device-approved top-up then settled: 0 to 0.1 CCD, owner nonce 10
  (`58d54932…`); a repeat run planned 0. Owner next nonce 11.
- Expired-agent run after the real lease end: Claude Code refused (`expired`),
  hostile agent with the unchanged expired permission refused by the seller (403
  `expired`), wallet (0.1 CCD, nonce 4) unchanged. M3 exit met.

## 2026-12-04 — M4 device-controlled spending: code, host tests, no-press device cases

- Branch `m4-device-spending` from the M3 tip. PR #4 was not yet merged when the
  branch was made; it merged at 19:20 UTC (main `e6e3e37`).
- Bundle v3 (`boop:bundle:v3`): per-payment limits split into unattended
  (agent wallet), countdown (owner, 15 s, vetoable) and hold (owner). v2 bundles
  no longer decode; M2/M3 evidence verifies with its own commit.
- Every device payment is now a transfer whose memo is the 32-byte request id.
  The device stores one record per request before showing it; spend is the sum
  of approved records, so reservation and request id are one write. A repeat
  returns the stored result (same signature bytes), changed content is refused,
  a veto, decline, timeout or restart is final. Nonce high-water rebuilt from
  records at boot; a signed-but-unused nonce can be replaced, by hold only.
- Button: a tap never approves. Hold 1.5 s approves; during a countdown any
  touch (edge interrupt) vetoes, checked again after signing and before the
  signature is released. Countdowns are offered only after a press since boot,
  three in a row at most. Host heartbeat with chain time every 2 s; 6 s silence
  drops the request.
- Supervisor (`npm run supervisor`): holds the serial port and no key, agent
  requests are signed by the agent wallet, offline device means refused (never
  queued), only the chain decides settlement. Replaces `x402:pay`.
- Checks: 63 host tests; device 70/70 no-press cases with epoch 3 stored
  (`firmware/diagnostics/2026-12-04-bundle-v3-pre.txt`); golden vectors
  recomputed with Python hashlib. Not yet live: no v3 bundle activated.

## 2026-12-04 — M4 live proofs, complete

- Epoch 4 activated by the user's hold (commitment `d58d4c19…`). First active run
  was 97 passes and 3 failures: two `pay` commands were unknown (inferred: 256-byte
  serial buffer while the display draws). Kept as `…-rx-overflow.txt`; with a
  2048-byte buffer 100/100 in three runs, the last after the fix below.
- Security review findings fixed: a seller payment buys only the service it was
  made for (records are bound to path and amount, new test); countdowns are not
  refilled by a press that answers a request, and a veto or decline clears them.
- Live, user at the board (presses confirmed): first countdown vetoed by the user
  (no signature, owner nonce 11 unchanged); next request was a hold (the new rule)
  and a tap declined it; a countdown untouched settled 0.1 (`20b245e2…`); a 0.3
  hold settled (`3d4217c3…`); supervisor killed mid-countdown, stored signature
  returned on restart, retry paid once (`d628cc47…`).
- Duplicates (3 concurrent per request, changed amount, seller repeat): owner
  nonce 14 before and after. Device caps, reset recovery and an unplugged board:
  `docs/evidence/2026-12-04-m4-device-spending.json`.
- 64 host tests, both firmware profiles build.
- Follow-up security finding fixed: a veto settles on the raw button edge, and the
  debounced press that followed looked like an idle press and refilled the
  countdowns. A press now counts as idle only after 300 ms of stable release with
  no request waiting, also when a request starts and ends within one loop.
- Physical check of that fix: **not proven yet**. A tap shorter than the 35 ms
  debounce vetoed and left `countdowns=0`, but no debounced press followed, so the
  bug's path was not exercised (`…-veto-gate-short-tap.txt`). In the repeat nobody
  pressed and the test script let the countdown run out, so **the device signed a
  real 0.1 CCD payment** although the user had been told nothing could be paid
  (`…-veto-gate-not-vetoed-signed.txt`). The user confirmed they had not pressed.
  It was never submitted, had no sponsor signature and expired: owner nonce 14 and
  balance unchanged in a finalized read at 20:07:19 UTC, after the expiry. The
  device keeps the 0.1 CCD counted (spend 0.6, researcher's day cap used up) and
  its last signed nonce is 14, so the next payment at nonce 14 is hold-only. The
  script now cancels after 10 s. Repeat the check with epoch 5.

## 2026-12-04 — M5 dashboard and anchored audit log

- `packages/concordium/src/audit.ts` (hash chain, 4 tests), `audit:anchor`,
  `audit:verify`, supervisor `GET /` and `GET /state` (read-only, host check, CSP,
  text-only rendering). Removed the never-set `failed` supervisor status.
- Live: log of 8 entries anchored (`33d5b3b9…`), verified against the chain
  including the three payments; changed and shortened copies are refused. A
  0.1 CCD request was refused by the board itself (`agent_budget`), no press.
- The page flagged device 0.6 against host 0.5 CCD, the signature from the failed
  veto-gate run, correctly.
- 68 host tests, both firmware profiles build.

## 2026-12-04 — M6 attack demo and trust document

- Review finding fixed: the dashboard's anchor cache was keyed on the transaction
  alone; now on transaction and anchored data.
- `npm run attack`: 13 compromised-host attacks refused by the board, 10
  malicious-agent attacks refused by the supervisor or the board; owner nonce 14
  before and after (`docs/evidence/2026-12-04-attack-demo.json`). The first run
  failed only because the board was unplugged; the script now stops when the
  board is missing. Impersonating `sim-shopper` gave HTTP 500 (wallet not on
  chain); now refused as `bad_agent_signature`, with a test (69 host tests).
- `docs/TRUST.md`. Audit log re-anchored with the new live entries.

## 2026-12-04 — M7 preparation

- Clean-install rehearsal from a fresh clone of `m5-dashboard`: `npm ci`, check,
  69 tests, demo, both firmware profiles build. History scanned for the three
  local secret keys: none.
- `docs/DEMO.md`, `docs/VIDEO.md`, `docs/SUBMISSION.md` (draft), and
  `policies/demo-epoch-5.json` for the next activation.

## 2026-12-05 — Wi-Fi link and live demo dashboard

User asked for Wi-Fi as well as USB, a smooth demo and a full onboarding UI
(two days to submission). Chose: board joins the owner's Wi-Fi.

- Firmware `wifi_link.cpp`: joins the stored network, listens for the host's UDP
  beacon (port 4023), connects to it (TCP 4022) only while nothing is pending.
  Handshake: board nonce, host nonce and HMAC proof, board proof; session key
  from the pairing key. Frames `F seq line tag`, tag = HMAC(session, dir | seq |
  line)[0..16]; a bad tag, sequence or line ends the link. Host pings every 2 s;
  either side drops a silent peer. `wifi-*` commands only over USB. `state`
  now reports `newest` epoch and `wifi`. OLED line 2: `Key ok. WiFi <state>`.
- First build failed: `link` clashes with POSIX `link()`, `LINE_MAX` with a libc
  macro; renamed.
- Host: `scripts/transport.ts` (USB, Wi-Fi, relay), `DeviceLink` over any of them
  (USB preferred; switches only between exchanges; payment key checked on every
  new link). Supervisor lends the board over `.boop-state/device.sock` (0600) and
  refuses agent requests meanwhile; reloads newer bundle files; dashboard
  actions (`POST /action`, exact Origin + `X-Boop` header) run the existing
  scripts as child processes. `bundle:activate`, `agent:topup`, `attack host`
  take `supervisor`. `serial-bundle.py` no longer used by activation.
- `npm run demo:live`, `npm run wifi:pair` (password typed by the user, hidden).
- Tests: 74 pass (5 new for the Wi-Fi protocol). `firmware/test-native/check.sh`:
  the firmware's HMAC code built natively agrees with the host.
- Flashed. Over USB: keys, records and epoch-4 counters intact; `wifi=off`.
  Dashboard checked in Chrome; hacked-laptop attack run from the page through the
  relay: 13/13 blocked, owner nonce unchanged at 14.
- Not done: Wi-Fi on a real network (needs the user to pair), paid steps from the
  page (need epoch 5).
- Security review finding (fixed): `wifi:pair` through the relay would have sent
  the `wifi-set` line, with the password, over Wi-Fi (tagged, not encrypted)
  whenever the supervisor's active link was Wi-Fi; the board then refuses it,
  but too late. Now `wifi:pair` refuses unless the link is USB, and the Wi-Fi
  transport never sends a `wifi-` line (test added).
- Commit review findings (fixed, reflashed): (1) a frame such as `F 01 <tag>`
  made the payload length negative and read out of bounds before the tag check
  (reachable only on an authenticated or relayed link); the sequence is now plain
  decimal ending before the tag. (2) Unsigned beacons let anyone on the network
  steer the board to the wrong host (denial of service); beacons now carry an
  HMAC with the pairing key over port and sender IP, and the IP must match.
  Native check extended to the beacon tag; 75 tests pass; USB re-verified.

## 2026-12-05 — M8: the board stands on its own (PRD chain scan, setup page)

User asked how the PRD's "device on Wi-Fi scanning the chain and showing what
happened, settings from a page" compares with what exists, then asked to build
it all and raise a PR. PRD source: the original .docx (handover, Documents).

- `chain_watch.cpp`: FreeRTOS task on core 0 reads wallet-proxy over HTTPS
  (Amazon roots copied from the macOS root store into `chain_roots.h`;
  ArduinoJson 7.4.1 added): owner nonce and each agent wallet's transactions
  every 12 s, positions in NVS. `main.cpp` labels events from the bundle and
  alerts on an owner nonce the board did not approve, an unlisted payee or an
  amount above `autoCap`; catch-up summary; permission countdown on the idle
  screen (clock from the HTTP Date header, display only).
- `web_page.cpp`: setup hotspot (proposal confirmed by a hold) and read-only
  status page at http://boop.local. First flash crashed (`tcpip_send_msg_wait_sem
  Invalid mbox`): the server opened its socket before the network stack; now the
  hotspot or STA mode starts first.
- `wifi_link.cpp`: a network without a pairing key ("online"); `wifi-key`,
  `wifi-host` (fixed supervisor address), `wifiSaveNetwork` for the hotspot.
  `wifi:pair` gains `--key-only` and `--host`.
- Supervisor/dashboard: "Seen on chain by the board" panel, chain setup check,
  asks a newly linked board for its notices.
- Found and fixed: `DeviceLink.waitConnected` looped on a Set (always truthy) and
  returned at once; `wifi:pair` then refused ("not linked over USB"). Activate,
  top-up and the attack demo had the same race. Test added; 76 pass.
- Security review findings (fixed, flashed): hotspot proposal not bound to the
  confirmer (now a 4-digit code on page and OLED, full name, seen-nearby flag),
  no Host check (DNS rebinding; now refused), 8-digit hotspot password (now 12
  characters, 60 bits, hotspot closes after 10 minutes), substring match for
  "seen nearby" (now exact).
- Live (evidence `docs/evidence/2026-12-05-board-chain-watch.txt`): hotspot seen
  from the laptop; the user set their Wi-Fi from a phone; status page served
  (foreign Host 400); a 0.05 CCD wallet purchase `54b42c0c…` appeared on the
  board within one poll; laptop paired with `--key-only`; supervisor linked over
  real Wi-Fi (board .48, laptop .46); fixed-address mode linked, then back to
  beacon.
- Not seen live: a red alert, the away summary, the hotspot code comparison, a
  DNS name as fixed host. Renewal without the laptop not built.
- Epoch 4 actually ends 2026-12-04 19:32 UTC = December 5 01:02 IST (the
  handover's UTC date was right; local dates here are IST).

## 2026-12-05 — Board renews and publishes by itself (firmware, flashed)
- Status page (boop.local) is editable only while the board is wired to a computer on its native USB port (`HWCDC::isPlugged`); read-only otherwise. POSTs need a JSON body and a same Origin.
- Renew (same or edited numbers) is built on the board from its stored bundle, reviewed on the OLED, signed after a hold, then its commitment is published as a RegisterData from the owner account via wallet-proxy `/v0/submitTransfer`, followed with `/v0/submissionStatus`. `/bundle.json` serves the result.
- Verified without spending: the board's rebuilt epoch-4 bundle file equals the laptop's (envelope, leaves, proofs, root); the board's commitment digest equals the SDK's `getAccountTransactionSignDigest`; wallet-proxy parsed a transaction from the board with an invalid signature and rejected it (owner nonce unchanged). Read-only and refused-POST paths checked over Wi-Fi.
- Not yet verified: a live renewal (needs the cable on the USB port and the owner's hold). Not built yet: the supervisor pulling `/bundle.json`.

## 2026-12-06 — First board-published renewal; USB stall fix
- Epoch 5 was renewed from boop.local and published by the board itself: RegisterData `1ebe2308326d18d9422a31cfda98ae8065af3bb69680ca31bbb936ebec9883ba` from the owner account, finalized and successful (2nd try; the first try's error was not kept). `/bundle.json` served it after a reboot. It was issued 2026-12-04 19:58 UTC and expired 24 h later, so the seller check today correctly says `expired`.
- Reported: the board "stopped" once plugged into its USB port. Likely cause: HWCDC waits up to 100 ms per write when the host does not read the port, which slows every log line. Fix: `Serial.setTxTimeoutMs(0)`; the wired signal is smoothed (2 s); the OLED and page say "WiFi ok" instead of "waiting" (which meant: on Wi-Fi, waiting for the laptop). Flashed; Wi-Fi and chain watch come back on their own. Not yet retested on the USB port.
- `boop.local` takes about 5 s to resolve on macOS (an IPv6 lookup times out; the board answers IPv4 only). `curl -4` is instant.

## 2026-12-06 — Board page redesign, agent editing, wallet keys (branch m9-board-ui)
- The user found the page rough and missing basics (adding agents, payees, wallets; copying an agent's key). Chosen with the user: the board keeps agent keys (accounts are made in Concordium Wallet, which needs an identity), wordmark logo, deadline December 7.
- New page in `firmware/src/web_assets.h`: tabs Overview / Agents / Activity / Settings, draft-and-review editing, dialogs, balances from wallet-proxy in the browser, mobile layout. Re-renders only when the data changes (the 3 s poll used to rebuild the page and drop clicks).
- Firmware: `/renew` takes the full agent list (ids, wallets, badges, limits, payees), sorts and checks each leaf with `parseLeaf` before the hold. `wallets.cpp`: 6 key slots in NVS, Base58Check decoding, public key checked against the file. `/keys/import` (wired), `/keys/request` + `/keys/take` (hold on the board, code shown only to the asking page, one-time token, 60 s, key wiped after). OLED screens "SHOW KEY? 1234" / "DELETE KEY? 1234" with the full address.
- Security fix during review: the status data first carried the show-key code, so any viewer's banner would "match"; removed.
- Verified: builds (34.6% flash); flashed over COM; real page served over Wi-Fi with no console errors, balances load, epoch 5 shown expired; all four write routes answer 409 read-only, foreign Origin 403. Edit, review, renew body, key request and reveal flows tested in Chrome against a local mock server.
- Not verified: anything wired (renewal with an edited list, import/show/delete of a key on the real board).
- Automated security review after the commit: (1) real stack overflow, the status JSON hex-encoded the 32-byte device key into a 51-byte buffer; fixed (65). (3) key import needed no hold, so a device on the network could plant a key while the board was wired; import now waits for a hold with name, address and code on the OLED, seed held in RAM and wiped on refusal or timeout. (2) wired state is board-wide, not per request: accepted, every key action needs the hold plus a code only the asking page sees, and the key goes only to the request's token. (4) keys over plain HTTP: accepted and documented in TRUST (USB-only would need a laptop tool). Flashed; read-only refusals rechecked.
- User report: "Change Wi-Fi network" could not be stopped. The board leaves the home Wi-Fi for its hotspot and only the 10-minute timeout or a restart brought it back, so the page just went offline. Now: a confirmation dialog explains this first; a tap on the board (OLED says "WIFI SETUP  Tap=stop") or Stop setup on the hotspot page (`POST /wifi-setup/stop`) returns to the saved network; the status page shows "In Wi-Fi setup" while away and reconnects by itself; mDNS restarts after setup. Flashed over COM; stop route answers 409 when not in setup. Not yet tried live: open setup, then tap to stop.
- Brand logo received (mint button with a check, happy face, "boop" wordmark). The mascot is redrawn as a ~1 KB inline SVG on a light tile (header, setup page, favicon); the page accent is now mint, amber only for things waiting on a hold. A 512 px copy of the logo is in `docs/brand/boop-logo.png`. Flashed; seen live from the board.
- Light theme to match the logo (user request: light mode, the logo's colours, its font for headings, a background, the logo). Paper background `#f7f5f0` with a faint dot grid and soft mint glows; white cards; ink `#12131a` text; primary buttons are mint with an ink border and a press shadow, like the board's button. Headings, the wordmark and big numbers use Poppins Bold (closest free match to the logo's lettering; SIL OFL, licence in `firmware/fonts/OFL-Poppins.txt`), served by the board at `/poppins.woff2` (16 KB, from `src/web_font.h`, made by `tools/embed_font.py`). The mascot sits in the Overview hero on wide screens (hidden on phones so the numbers keep the width). Status colours darkened for contrast on white. Flashed over COM (35.3% flash); seen live at desktop width and in a 390 px frame, no console errors. The setup hotspot page shares the stylesheet but was not opened live (that takes the board off the home Wi-Fi).
- Seen on the live page: epoch 6 was renewed from the page and published by the board, RegisterData `be571fa6993bf01449368bbfb37e3c93850ac508daa5e163eeb75a750fe286d2` (block `75ebbce3…02d3`, first try, on chain). This is the first renewal through the new page; whether the agent list was edited was not checked.

## 2026-12-06 — Agents tab: clearer limits and a setup guide (branch m10-board-usability, from m9-board-ui)
- The user asked what the agents on the page are and how to use them, and to fix three usability gaps: vague limit labels, setup spread over the page, Concordium Wallet and laptop commands, and unexplained defaults.
- Agent card: the five equal limit boxes are replaced by "One payment of…", a ladder in approval order: Pays alone (its own wallet, not asked) → Countdown (owner account pays after 15 s unless tapped; hidden when 0 or not above the alone limit) → Hold (owner account pays only after a hold) → Refused (above the hold limit). Then "Most per day" (owner money for this agent, refills included, as in `dailyCap`) and "Wallet refilled to" (`walletCap`, a top-up from the laptop after a hold). The old hint "The board refills its wallet" was wrong: the laptop asks and the board signs.
- Agent card "Next:" hint for active agents: wallet not on testnet, no identity badge, or balance under the pays-alone limit (with the `agent:topup` command).
- New "How to add an agent" guide at the top of the Agents tab (open while the board holds no wallet keys): make the wallet, `agent:register`, New agent, sign on the board, `agent:topup`, Show key → `~/boop-secrets/` + `config/testnet.json` → `agent:mcp` / `agent:buy`. Ordered so the badge goes into the first renewal.
- New/Edit agent dialog: limits grouped as "One payment" and "Per day" with plain help text, plus a live ladder preview that redraws as you type. The review list uses the same names.
- Verified: page JS syntax; rendered in Chrome against a local mock (one agent with countdown, one with countdown 0 and no badge) at desktop width, guide open/close, dialog preview redraws with countdown 0, no console errors; both firmware profiles build (35.5% flash). Not flashed; not checked on a phone width or on the real board.

## 2026-12-06 — Vault: the board controls agent money on chain (branch m11-vault, from m10-board-usability)
- Why: the user asked what the hardware adds if an agent holding its own wallet key can spend without the board. Answer built here: a smart contract that holds the agents' money and pays only within the board-signed daily permission, and that only the board can pause, resume or recall.
- `contracts/vault` (`boop_vault`, concordium-std 11): `deposit` (anyone adds CCD), `activate` (the day's 175-byte envelope plus the board's account-message signature, checked against credential 0 key 1 of the owner account on chain, epochs only go up), `pay` (agent leaf plus Merkle proof, payee in the leaf's list, amount ≤ auto cap, per-agent and total daily budget, not paused, permission valid now), `admin` (pause 1 / resume 2 / recall 3, signed by the board over "boop:vault:v1" | index | subindex | action | nonce | expiry, nonce strictly increasing, expiry ≤ 10 min ahead; recall also pauses and sends the whole balance to the owner), `view`. 13 contract tests on a local chain, including the real epoch-4 bundle bytes and the energy of admin calls (1.4–1.7k NRG).
- Testnet: module `af0b7301d01399a085651cd1cb1b033e62b46be398dcb95ee18c523a55c4ce89`, vault `<13267,0>` (init `01683c82…`), owner deposited 1 CCD (`b6b73cdd…`). It refuses the expired epoch-4 permission (`expired`), as it should. `npm run vault -- deploy|status|deposit|activate|admin`, every write simulated first, sent only with `--submit`.
- Rehearsal on testnet (`scripts/vault-rehearsal.ts`, evidence `docs/evidence/2026-12-06-vault-rehearsal.json`, vault `<13268,0>`): there the owner and the "board key" are the sponsor account signing in software, so it proves the contract, not the board. Steps: pay before permission refused; deposit; activate; agent W pays 0.05 CCD from the vault with its own wallet unchanged (sponsored); over cap, unlisted payee, edited leaf all refused; pause; pay refused; replayed and foreign-key resume refused; resume; pay 0.03; over agent budget refused; recall empties the vault.
- Laptop: `packages/concordium/src/vault.ts` (encoders/decoders, simulate, sponsored `vault.pay`); an agent with `"payFrom": "vault"` simulates first and is refused by the vault before signing; the seller accepts a vault payment only to its own vault, amount 0 to the contract, sponsor = its fee payer, energy 5k–60k and ≥ simulated + 1000, sender at its next nonce with nothing pending, then sponsors and submits it itself (the x402 facilitator only does transfers). 7 tests in `vault.test.ts`; 83 tests pass.
- Firmware: the board signs and sends vault admin messages itself. Long hold (3 s) on the idle screen asks to pause (or resume when paused); the page has a Vault card (Pause over Wi-Fi; Resume and Recall wired only, or by the long hold on the board); serial `vault pause|resume|recall`, `vault-state`. The OLED asks "PAUSE AGENTS? Hold=YES Tap=NO". After the hold: admin nonce = max(clock, last + 1) stored in NVS before signing, account-message signature with key 1, then an UpdateContract `boop_vault.admin` from the owner account (energy ceiling 30000) through wallet-proxy, followed to finalization. Paused state is recorded only after a successful outcome; while paused the board refuses owner payments too. Owner nonces it used are recognised by the chain watch (no "OWNER SPENT" alert). The board's 126-byte payload equals the SDK's `serializeAccountTransactionPayload` for the same call. Both profiles build (35.8% flash); the Vault card checked in Chrome against the mock (both states, no console errors).
- Wallet-proxy path checked without spending: a 186-byte UpdateContract `boop_vault.admin` from the owner account in the board's exact format (nonce 18, zero signature) was parsed and forwarded, then refused ("Transaction rejected by the node"); owner nonce stayed 18. A malformed one fails differently ("Parsing input failed").
- Not yet done: flashing; the real board activating `<13267,0>` with a fresh permission and a live board pause/resume; `"payFrom": "vault"` for the researcher in `config/testnet.json` (set it after the board's permission is active in the vault). The board was not connected this session.
- Security review (automated, during the session): sponsor fee drain with low energy or a stale nonce, fixed as above. Activation is not bound to one vault address: accepted, the permission is the board's global daily permission and epochs only go up; admin messages are bound to the vault.
- Live with the real board (later the same day): firmware `57cabc2` flashed over COM. The vault accepted the board-signed epoch-6 permission from `boop.local/bundle.json` (activate `55ee9c9b…9e76`). The researcher bought the 0.05 CCD report from the vault (`f4f0ec20…6e44`; agent wallet unchanged at 0.05 CCD, vault 1.00 → 0.95). The user paused and resumed from the board's button; the board signed and sent both from the owner account (pause `85b0eae3…8825`, resume `35100a32…16c3`, both successful `boop_vault.admin`). A purchase after the resume paid (`4df861c2…1dc1`, vault 0.90). Researcher now has `"payFrom": "vault"`. Not seen live on this vault: a purchase refused while paused (shown on the rehearsal vault and in tests). Evidence `docs/evidence/2026-12-06-vault-board.json`.
- Above the auto cap in vault mode (live, same day): no code change was needed. With the supervisor linked to the board over Wi-Fi, the agent's preflight returns `ask_owner` above the auto cap before the vault branch, so the board decides. 0.10 CCD chain-parameters: hold, owner account paid (`231aeecd…0f60`); 0.30 CCD validator-list: declined on the board, then held and paid (`797481eb…e902`). Vault stayed at 0.90 CCD. Earlier in this session I had told the user this path was not wired; that was wrong. Known limit written in TRUST: vault and board keep separate day counters.
- Pause test asked by the user (live): the user paused from the board (admin nonce 1796565684). A 0.05 CCD vault purchase was refused by the vault (`paused`); a 0.10 CCD purchase through the board was shown with a countdown and then aborted ("Agents paused"), nothing paid. Changed: the board now refuses a payment request at intake while paused (`BOOP_ERROR agents_paused`, OLED "Refused: paused"), keeping the approval-time check for a pause during a countdown. Flashed over COM; the same 0.10 CCD purchase was refused on arrival (`refused:agents_paused`). Vault stayed 0.90 CCD.
- The user resumed from the board (`432e6cf2…a549`). A third 0.05 CCD vault purchase was refused `over_agent_budget`: the vault allows an agent at most min(daily cap, wallet cap) per day unattended, here 0.10 CCD, already used. As designed, but it was not written down; ARCHITECTURE and TRUST now say so.
- Epoch 7 renewed by the user on the board page and published by the board (`8fa83b86…7ea8`); vault activated with it (`28cdfbfb…7ccc`). After the resume: 0.05 CCD from the vault (`3e58b58e…0849`) and 0.10 CCD by hold from the owner account (`fec3d46e…6aa0`). The testnet node timed out several times (gRPC `Deadline exceeded`, `ETIMEDOUT`) and the seller answered `internal`; both payments had landed or were landing, and re-running the purchase resumed them (`resumed: true`), one payment and one board signature each.
- PR #9 (`m11-vault` → main) opened and merged at the user's request: M9, M10 and M11 (also #8's commits). Before merging: typecheck, 83 tests, no secret values from `~/boop-secrets` in the diff.

## 2026-12-06 — New payees: the board asks (branch m12-new-payee, from main f0d6846)
- Why: the user pointed out that agents will meet shops nobody listed ("we don't know exactly what all agents we want to pay") and asked for the board to ask instead of refusing.
- Agent preflight: a payee outside the leaf is never paid alone; with a supervisor it becomes `ask_owner` whatever the amount (up to the hold limit). `checkPaymentScope` takes `{ newPayee }`, allowed only for the owner as sender and never to the owner or the agent's own wallet.
- Supervisor: unlisted payee accepted unless it is the owner or any agent wallet in the bundle (owner money into an agent wallet would bypass its top-up limit); record carries `newPayee`.
- Firmware: unlisted payee → `newPayee`, OLED "NEW PAYEE x CCD" with the full Base58 address on two lines, agent, what is left today; hold only, never a countdown; `payee_is_agent_wallet` refused; `paymentProblem` checks the same before signing. `BOOP_PAY_PENDING ... hold new_payee` (extra last token; `hardware-veto-gate.py` now reads the approval kind by position). Both profiles build (35.8% flash).
- Seller: owner-signed transfers skip the list check (the owner account signed them); vault payments still need a listed payee, on chain. `npm run seller -- --shop ADDRESS` runs the same products on port 4030 paid to ADDRESS (own state file). `agent:buy` accepts a URL; MCP tool `buy_url` lets a model buy from any seller URL under the same rules.
- Board page: agent cards say "Anyone else: the board shows the full address and asks for a hold, every time, up to …".
- Tests: 85 pass (new: scope option, supervisor new-payee and agent-wallet refusal, agent buys from an unlisted shop through the device, decline, owner/own wallet never a new payee). Typecheck clean.
- Not done: flashing and the live test; the board was not reachable this session (no USB port, boop.local silent). Needs a testnet account outside the list to act as the shop.
- Live (same day): flashed `1248e9d` over COM. The board was on epoch 9 (renewed by the user, published by the board, commitment `e9690d8b…`; saved as `docs/evidence/2026-12-06-bundle-epoch-9.json`); the first try with the laptop on epoch 7 was refused by the board (`epoch_mismatch`). Shop paid to the user's new account `3eyGNwsC…uBG1F5` (not in any list). Tap: declined (`BOOP_PAY_PENDING … hold new_payee`), nothing paid. A 0.10 CCD try expired without a full hold. Hold: 0.05 CCD paid from the owner account (`f6c63f55…fb6b`), confirmed by the supervisor, delivered by the shop; the account went 0 → 0.05 CCD. The owner account as shop was refused by the agent (`payee_not_allowed`). Evidence `docs/evidence/2026-12-06-new-payee-board.json`.

## 2026-12-06 — The board updates the vault itself (branch m13-vault-auto-activate, from m12-new-payee)
- Why: the user asked whether every epoch needs a vault update; it did (`npm run vault -- activate`), and they asked to fix that first.
- Firmware: `VaultAction::Activate`. When a board renewal reaches the chain (`BOOP_PUBLISH done`), or at boot when the board's published permission is newer than the last epoch it activated, the board sends `boop_vault.activate` from the owner account: 291-byte payload (envelope length u32 LE, the 175-byte envelope rebuilt from the active bundle, the bundle signature kept for /bundle.json). Same path as pause/resume: fresh owner nonce, nonce recorded as ours before signing, wallet-proxy, followed to the end. No extra hold. Pause untouched. Activated epoch in NVS (`boop-vault/activated`); status JSON `vault.epoch`, `vault.canActivate`; chain watch notice "Vault updated"; retry with serial `vault activate` or the wired page's "Send permission to vault" (POST /vault {"action":"activate"}, wired only).
- Payload checked against the SDK's `serializeAccountTransactionPayload` for epoch 9: equal (291 bytes). Dry run: vault accepts epoch 9, 1163 NRG.
- First flash: the board tried at boot and stopped with "Publisher busy": `chainPublish` refuses transactions over `CHAIN_TX_HEX` (512 hex chars); an activation is 702. Raised to 768. Nothing was sent.
- Second flash: the board activated epoch 9 by itself (`3ca58711…b1a3`); `npm run vault -- status` shows epoch 9 active until 2026-12-07 14:17 UTC. Researcher bought 0.05 CCD from the vault under it (`820d705b…3a1f`, vault 0.85 → 0.80). Evidence `docs/evidence/2026-12-06-vault-auto-activate.json`.
- Both profiles build; page script syntax checked with node. Not yet seen: the trigger right after a renewal from the wired page.
- PR #10 (`m13-vault-auto-activate` → main, M12 + M13) opened and merged at the user's request. Before merging: tsc clean, 85 tests, no key material from `~/boop-secrets` in the diff.

## 2026-12-06 — OLED idle face and wording for the demo video (branch m14-oled-idle, from main 47b0da3)
- User's request before recording: an idle animation, "device" instead of "board", and "Wi-Fi" instead of "Wi-Fi + laptop".
- Idle face: after 20 s with no activity (activity = a press, a request starting or ending), the idle status screen gives way to two rounded robot eyes that look around and blink; paused shows shut eyes and "agents paused"; captions "renew today" / "no permission" when that applies, otherwise "boop". Anything that asks or tells (requests, notices, alerts, Wi-Fi setup) draws as before. A press shows the status screen again (and still counts as an idle press); a 3 s hold from the face still asks to pause. The OLED bus runs at 100 kHz (~0.1 s a full frame), so the face is redrawn only when the eyes move or blink.
- "WiFi +laptop" (Wi-Fi linked to the supervisor) now reads "WiFi ok".
- Wording: user-facing "board" → "device" in OLED texts, device page, setup page, problem messages, and the laptop dashboard/supervisor labels (identifiers and the bundle's `publishedBy: "board"` unchanged).
- Checks: both profiles build; tsc clean; 85 tests; page and dashboard scripts parse. Flashed; device back online (Wi-Fi linked, chain ok, vault epoch 9 kept, no re-activation). The eyes on the OLED: user to look.
- Follow-up: last "board" messages from the wallet store, chain watch and Wi-Fi ("on the device", "Device not online"); the served page has no "board" left. Flashed.
- Bug found in the demo dry run (pre-existing since the M11 pause hold): after any payment ended, `requestKind` stayed `Payment`, so the result screen (PAID/DECLINED/VETOED) stayed up and the 3 s pause hold, idle face and status refresh never ran until the next request. Fix: the result shows for 8 s (an approved payment waits up to 30 s for its settlement result), then the device is idle; a press dismisses it at once and the same press can go on to the 3 s pause hold. A late settlement result is still accepted and shown as "Paid"/"Not paid" on the status line. Dry run before the fix (epoch 9): vault 0.05 6f2e3015…, hold 0.30 85eb8cc7…, countdown 0.10 22cc2387…, countdown tap vetoed, new payee tap declined. Flashed over the device's USB port.

## 2026-12-07 — Demo recording run (epoch 10)
- User renewed to epoch 10 on the device page; the device published it (c76301cc…) and activated epoch 10 in the vault itself: M13 seen right after a fresh renewal.
- Recorded run: vault 0.05, hold 0.30, countdown 0.10, new payee hold, pause (vault refused a buy while paused) and resume all worked; a countdown tap retake vetoed. Evidence: docs/evidence/2026-12-07-demo-run-epoch-10.json.
- Two earlier attempts failed off-device: the seller had run ~6 h and its testnet gRPC connection timed out on every submit (`Deadline exceeded`, seller answered `internal`); the agent then correctly refused new purchases (`earlier_payment_unresolved`) until the unsent payment expired. Restarting the sellers fixed it. Also: the supervisor reports a failed account lookup as `bad_agent_signature`. Follow-ups: seller reconnects after a timeout; distinct supervisor error for lookup failures.

## 2026-12-07 — Docs for hackathon readers (branch m15-docs, from main e417c6b)

- README rewritten as the entry point with the logo (`docs/brand/boop-logo.png`): problem, how it works (diagram, tier table), Concordium building blocks, try without hardware, build the device, run the full demo, using the device, connect an agent over MCP, testnet proof with explorer links, security limits, repository map. No links to the build-process files.
- SUBMISSION, INTEGRATIONS, DEVICE_ENROLLMENT, firmware README and HARDWARE rewritten as references; DEMO, TRUST and ARCHITECTURE lose milestone/date tags, dev notes and the pasted-key line. `docs/VIDEO.md` (internal plan) removed. User-facing text says device; hardware terms keep "board". MILESTONES and this log are unchanged history.
- Checks: typecheck clean, 85 tests pass. Root dev files (AGENTS.md, CLAUDE.md, handover.md, BUILD_LOG.md, docs/MILESTONES.md) stay in the repo, unlinked.

## 2026-12-07 — Verified by Concordium badge and the registry MCP server (branch m16-badge, from m15-docs)
- Found while filling the submission form: Concordium's own `check_badge` (Agent Registry MCP server) said agent #1632 was registered, active and its card hash matched, but `badge_valid: false`, because the card carried no Verified by Concordium badge extension. Our own check never looked for it.
- Fix: the card was rebuilt with the MCP server's `build_agent_badge` (testnet), plus a Boop extension saying the agent's spending is supervised by a Boop device and naming vault `<13267,0>`. It was hosted as a new revision of the same gist (served bytes equal `docs/agent-cards/researcher.json`), then anchored with `npm run agent:register -- uri` (dry run, then `--submit`): setAgentURI `f8525748…b5d0`, finalized. No device needed (owner account key on the laptop). Concordium's checker now says `badge_valid: true`, 15 of 15 checks, no issues. Evidence `docs/evidence/2026-12-07-verified-badge.json`.
- Sellers also ask the registry MCP server (`token_address`, then `check_badge`, cached 60 s) after their own on-chain badge check passes: an invalid verdict refuses (`registry_badge_invalid`); an unreachable service is logged and the seller relies on its own check. `agent:register -- check` and the dashboard's agent identity line show the verdict. Tests: 87 pass (seller refuses an invalid badge, accepts when the service is down, checker caches). Live: `agent:register -- check 1632 researcher` gives `ok` / `registryMcp: ok`. Not yet seen live: a purchase through the seller with the registry check on (needs an active permission).
