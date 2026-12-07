# Enrolling the device key on an owner account

Boop's device signs from a Concordium account it does not create. A Concordium account is an identity credential with a list of public keys and a threshold; generating a key does not make an account. So the device's key is **added as a second key** to an account the owner already has.

After enrollment the owner account's credential 0 holds:

| Key index | Key | Held by |
| --- | --- | --- |
| 0 | The original wallet key | Concordium Wallet |
| 1 | The device's Ed25519 key | The device, never exported |

The threshold stays at 1. The device can sign owner payments, vault admin messages and the daily permission alone, and the vault and sellers verify those signatures against this key on chain. Removing key 1 from the account revokes the device everywhere.

This is **1-of-2, not exclusive custody**: the wallet key can still spend without the device. Use a dedicated testnet account for Boop, not your main wallet account.

## Steps

1. **Read the device's public key.** Flash the firmware, open a serial monitor and send `payment-key`, or read it from the device page (`deviceKey` in `http://boop.local/status.json`).

2. **Create a throwaway testnet account** in Concordium Wallet and fund it with some test CCD.

3. **Export that account's key** from Concordium Wallet. Keep the file outside the repository; `.gitignore` blocks `*.export`, `*wallet-export*.json` and `secrets/` as a safety net.

   Concordium Wallet cannot currently build a credential-key update for an external key itself (its approval prompt cannot display the new keys), which is why the update is built on the laptop from the export.

4. **Dry run the key update:**

   ```sh
   npm run enroll:device -- PATH_TO_EXPORT DEVICE_PUBLIC_KEY_HEX
   ```

   It prints the account, the full old and new keys, the threshold, nonce, energy, fee estimate and a confirmation code. It refuses non-testnet exports, an export whose signing key does not match its public key, and an account whose credential 0 does not hold exactly the exported key.

5. **Submit it:**

   ```sh
   npm run enroll:device -- PATH_TO_EXPORT DEVICE_PUBLIC_KEY_HEX --submit CODE
   ```

   It signs with the export, submits to the genesis-pinned testnet node, waits for finalization and reads the credential back. The signing key is never printed.

6. **Verify on chain:**

   ```sh
   npm run testnet:check -- OWNER_ACCOUNT_ADDRESS DEVICE_PUBLIC_KEY_HEX
   ```

   The device key should be reported `present` at credential 0, key 1, with thresholds of 1.

7. **Point Boop at your account.** Set `OWNER_ACCOUNT` and `DEVICE_KEY` in `packages/concordium/src/bundle-file.ts`. The enrollment script also pins the expected device key in `firmware/diagnostics/2026-11-27-payment-key.json`; replace that file's key with your device's.

## Reference deployment

The reference device's key `fce2d0b9…c466` was enrolled on owner account `39mPWD5…ZrgVi8` in transaction [`ad987f1b…`](https://ccdexplorer.io/testnet/transaction/ad987f1bb0e7d9e509b603a26156d8376c528c4bb4a33a11f0c96829171d49f1). Records: `docs/evidence/2026-11-27-device-enrollment.json` and `2026-11-27-device-enrollment-check.json`.

## Optional: browser wallet connection check

`npm run wallet:check` serves a local page at http://127.0.0.1:8787 that connects to Concordium Wallet (testnet) and confirms the network and the selected account. It requests a connection only, never a signature or transaction.

Sources: [account concepts](https://docs.concordium.com/en/mainnet/learn/accounts/account-concepts.html), [credential deployment](https://docs.concordium.com/en/mainnet/how-to/integrations/wallet-sdk/wallet-sdk-credential-deployment.html), [transaction reference](https://docs.concordium.com/en/mainnet/tools/transactions.html).
