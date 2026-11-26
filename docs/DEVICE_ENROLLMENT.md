# Boop testnet device enrollment

Status: November 27, 2026. Device candidate key generated and reset-tested;
account enrollment and payment signing are not implemented.

## Corrected account model

A generated Ed25519 key does not create a Concordium account or derive its
address. Account creation deploys an identity credential, including its public
keys and threshold. The existing funded browser-wallet account is not controlled
by the ESP32. Do not fund the demo identity or treat a public key as an address.

Sources: [official account creation guide](https://docs.concordium.com/en/mainnet/how-to/integrations/wallet-sdk/wallet-sdk-credential-deployment.html),
[account concepts](https://docs.concordium.com/en/mainnet/learn/accounts/account-concepts.html).

## Prepared hardware

`payment-key` returns the public candidate from isolated `boop-pay-test` NVS.
No command signs with this candidate, exports its seed or changes account keys.
Public evidence: `firmware/diagnostics/2026-11-27-payment-key.json`.
First USB read is trust-on-first-use, not proof of owner binding. Before enrollment,
show and verify its fingerprint on-device. NVS is unencrypted; testnet only.

## Enrollment investigation and required gates

1. User confirmed the Concordium browser extension. Verify the installed version
   and its supported credential/key operations. SDK support alone does not
   establish support in the wallet transaction approval interface.
2. Prefer a separate disposable testnet account. Keep identity secrets and
   existing signing keys inside the user's wallet. Do not request exports or
   load a root key on the host to work around missing wallet functionality.
3. Evaluate either credential creation using the device public key or an
   owner-approved credential-key update. SDK 12.0.3 contains
   `UpdateCredentialKeysHandler`; official CLI documents `account update-keys`.
   Neither route has been proven with the user's wallet. A key update can remove
   wallet access; do not submit an update before reviewing the exact keys,
   thresholds, recovery implications and target account with the owner.
4. Device must validate its enrollment context and display the public-key
   fingerprint, network and account information for physical confirmation.
   No generic host digest signing, including credential-deployment signing.
5. Read finalized account credentials from the pinned-genesis testnet node and
   verify the enrolled key, credential index, key index and thresholds. A
   1-of-2 setup retaining a wallet key allows wallet bypass and cannot be called
   exclusive device custody. A 2-of-2 setup requires wallet co-signing.
6. Only then supply the verified account address for a small test-CCD funding.
   Implement canonical transaction parsing, full recipient/amount/fee display,
   fresh approval, nonce/replay persistence and reservation handling before
   enabling payment signing. Compare bytes/digest against SDK test vectors.
7. Submit one physically approved testnet transaction, retain finalized hash
   and explorer evidence. This is a separate gate from account/key readiness.

[Official CLI transaction reference](https://docs.concordium.com/en/mainnet/tools/transactions.html).

No account keys, thresholds or funds were changed in this increment. Contract
vaults remain outside the agreed MVP; if the wallet cannot enroll an external
key without export, report that blocker and revisit the design explicitly.

## Browser extension investigation and connection check

The installed Chrome extension is 2.12.2 and the official release tag resolves
to commit `4b9868b188206e7171a53ce2142d154d3beba1ea`. The release lockfile pins
the wallet SDK to 12.0.2.

- Public WalletApi lists UpdateCredentials, but does not explicitly overload
  sendTransaction for UpdateCredentialKeys. These are different transaction types.
- The compatibility code and payload parser delegate to SDK JSON conversion.
  An offline test with SDK 12.0.2 preserved the replacement keys but lost
  `currentNumberOfCredentials`. Calling `getEnergyCost` on the parsed payload
  threw a `TypeError`. Restoring the count made the same fixture calculate
  energy successfully. The release prompt calls this cost function directly
  on the parsed payload when chain parameters are available.
- The prompt's generic payload renderer calls `toString()` on the replacement
  keys object. It renders `[object Object]`, so the owner cannot review the
  public keys and threshold in that prompt. These findings block using this
  route for Boop enrollment. No key-update request was sent to the extension.

Pinned official source:
[API](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet-api-helpers/src/wallet-api-types.ts),
[compatibility](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet/src/wallet-api/compatibility.ts),
[payload parser](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet/src/shared/utils/payload-helpers.ts),
[transaction prompt](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet/src/popup/popupX/pages/prompts/SendTransaction/SendTransaction.tsx),
[payload renderer](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet/src/popup/popupX/pages/prompts/SendTransaction/DisplayTransactionPayload.tsx),
[dependency lockfile](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/yarn.lock).

Run `npm run wallet:check`, then open http://127.0.0.1:8787 in the browser with
the extension. Unlock, select Testnet, connect the known funded account. The
page checks the exact genesis and expected account, and invalidates results on
account/network/disconnection events. If a connection event interrupts the first
check, run it again. The report can be copied for the build log.

The server serves only static files/configuration on loopback, accepts GET only,
checks Host, and has no wallet-report upload, signing or transaction endpoint.
The page requests connection only and does not request private information.
The user returned a successful report on November 27. It verifies the installed
wallet connection and account selection. The evidence records ownership signature,
device enrollment and transaction submission as false.

### Connection failure fixed

Installed public Chrome extension manifests report 2.12.2. The initial checker
CSP blocked WebAssembly used during provider startup. An isolated Chrome test
with that installed public bundle reproduced API absence under script-src self
and API presence with wasm-unsafe-eval added. General unsafe-eval stays blocked.
Evidence: docs/evidence/2026-11-27-wallet-csp.json. The detector now waits up to
five seconds for concordium#initialized; timeout suggests checking site access.
The user subsequently connected successfully. Their report is retained at
`docs/evidence/2026-11-27-wallet-connection.json`.

[Chrome documents that MAIN-world injection uses the page CSP](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts).

## Finalized credential check

Run `npm run testnet:check -- PUBLIC_TESTNET_ACCOUNT_ADDRESS DEVICE_PUBLIC_KEY_HEX`
to inspect the credential and key indices, public signing keys and thresholds at
the same finalized block as the balance lookup. A matching key reports `present`.
Review the complete account and credential thresholds before drawing any custody
conclusion.

At finalized height 51332164, the funded testnet account had one credential
with one wallet key at index 0. The account and credential thresholds were 1.
The ESP32 candidate was absent. See
`docs/evidence/2026-11-27-wallet-credential-check.json`.

Next, verify an account creation or update flow that keeps existing wallet keys
inside the wallet and lets the owner review the full replacement keys and
threshold. Exercise proposed encoding with synthetic keys before involving a
separate disposable testnet account. The funded wallet remains available for
later testnet funding once there is a verified device account.

## Approved route: throwaway account and host-side key update (November 27)

The user approved exporting the key of a separate throwaway testnet account
(never the main funded account `4U4g…YNMj`) so the host can submit the key
update that wallet 2.12.2 cannot build. `npm run enroll:device -- EXPORT_PATH
DEVICE_PUBLIC_KEY_HEX` (`scripts/enroll-device-key.ts`,
`packages/concordium/src/enrollment.ts`):

- Refuses non-testnet exports, the protected main account, an export whose sign
  key does not derive its verify key, and any device key other than the pinned
  payment candidate in `firmware/diagnostics/2026-11-27-payment-key.json`.
- Requires the on-chain credential 0 to hold exactly the exported key, then
  plans credential 0 = {0: wallet key, 1: device key}, threshold 1. This is
  device binding with wallet fallback (1-of-2), not exclusive device custody;
  rotating to device-only is a later, separate decision.
- Dry run prints the full keys, thresholds, nonce, energy, fee estimate and
  signing digest, and a confirmation code. `--submit CODE` signs with the
  export, submits on the genesis-pinned node, waits for finalization and re-reads
  the credential at the finalized block. The signing key is never printed.
- Supplies `currentNumberOfCredentials`, the field wallet 2.12.2 drops. Uses the
  SDK legacy transaction format because the 12.0.3 builder rejects type 13.

Offline tests cover RFC 8032 key derivation, refusal cases, exact payload bytes
and energy. A live dry run against a nonexistent account failed closed. Gate 4
(on-device fingerprint confirmation) is not yet implemented; the device key is
pinned to the reset-tested candidate instead. Keep exports outside the repo
(`.gitignore` also blocks `*.export`, `*wallet-export*.json`, `secrets/`).
