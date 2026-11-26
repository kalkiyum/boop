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

1. Identify the user's wallet application and verify its supported credential/key
   operations. This is the immediate outstanding user input. SDK support alone
   does not establish support in the wallet's transaction approval interface.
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
