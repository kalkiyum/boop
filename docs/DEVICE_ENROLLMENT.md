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

User confirmed browser extension November 27. Reviewed official repository main
at commit `4b9868b188206e7171a53ce2142d154d3beba1ea` (package version 2.12.2,
SDK dependency ^12.0.2). Installed user version is still unknown.

- Public WalletApi lists UpdateCredentials, but does not explicitly overload
  sendTransaction for UpdateCredentialKeys. These are different transaction types.
- Compatibility code includes UpdateCredentialKeysInput in its input union and
  delegates serialization to the SDK handler. Payload parsing delegates to the
  SDK too; the current UI has a generic payload display fallback. This suggests
  a possible runtime route, not verified installed-wallet support. Do not claim
  the extension either supports or categorically forbids external-key enrollment.
- No credential/key-update request has been sent to the user's extension.

Pinned official source:
[API](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet-api-helpers/src/wallet-api-types.ts),
[compatibility](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet/src/wallet-api/compatibility.ts),
[payload parser](https://github.com/Concordium/concordium-browser-wallet/blob/4b9868b188206e7171a53ce2142d154d3beba1ea/packages/browser-wallet/src/shared/utils/payload-helpers.ts).

Run `npm run wallet:check`, then open http://127.0.0.1:8787 in the browser with
the extension. Unlock, select Testnet, connect the known funded account. The
page checks the exact genesis and expected account, and invalidates results on
account/network/disconnection events. If a connection event interrupts the first
check, run it again. Copy the public JSON result back to the assistant and report
the extension version from the browser's extension details page.

The server serves only static files/configuration on loopback, accepts GET only,
checks Host, and has no wallet-report upload, signing or transaction endpoint.
The page requests connection only and does not request private information.
Successful connection is not a cryptographic ownership proof or key enrollment.
Actual extension interaction remains user validation; automated provider tests
are explicitly mocks. Device firmware unchanged.

### Connection failure fixed

Installed public Chrome extension manifests report 2.12.2. The initial checker
CSP blocked WebAssembly used during provider startup. An isolated Chrome test
with that installed public bundle reproduced API absence under script-src self
and API presence with wasm-unsafe-eval added. General unsafe-eval stays blocked.
Evidence: docs/evidence/2026-11-27-wallet-csp.json. The detector now waits up to
five seconds for concordium#initialized; timeout suggests checking site access.
Reload the page after the server restart. Actual connected-wallet acceptance
is pending; this isolated probe does not exercise account access or enrollment.

[Chrome documents that MAIN-world injection uses the page CSP](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts).
