# Concordium integration research

Reviewed November 24, 2026. These sources establish integration direction; working testnet endpoints, contract addresses and payloads must still be validated during M1. Never copy mainnet addresses into testnet configuration.

## Registry

The registry uses CIS-8004. Agent Cards are hosted documents whose raw-byte hashes are recorded on-chain. Native registration uses a Concordium owner account; external key bindings use CIS-8. Registration and card verification are separate from signing Boop permissions.

- [Registry reference](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/index.html)
- [Registration guide](https://docs.concordium.com/en/mainnet/how-to/integrations/agent-registry.html)

Implementation gates: obtain the testnet deployment, choose native accounts first, register and resolve a real agent, verify exact card bytes, and establish the device key's owner binding. Confirm how ownership changes/revocation invalidate cached authorization.

## Payments

The official overview describes a paid HTTP request, a CCD transaction, a transaction-hash payment payload and facilitator verification before returning content. Treat this as a documented flow, not proof that a particular SDK version or hosted facilitator supports our hardware signer.

- [Concordium x402 integration](https://docs.concordium.com/en/mainnet/how-to/integrations/x402-integration.html)
- [Concordium JavaScript SDK source](https://github.com/Concordium/concordium-node-sdk-js)

Implementation gates: pin and test the SDK, verify current x402 scheme and payload headers, locate a usable testnet facilitator or implement the documented verification path, determine the exact transaction bytes the ESP32 must sign, and verify settlement recipient/amount/asset/request binding. Do not substitute an ordinary transfer and claim a complete x402 integration.

## Audit

Select a supported transaction/contract recording mechanism after testing SDK access. Preserve audit content locally, record anchoring retries, and retain Merkle proofs if batches are used. No assumed explorer write API. Indexer reads are evidence of observed chain state, not a signing authority.

## Known inputs still needed

- ESP32-S3 N16R8 and MAX98357A now confirmed; user reconfirmed the board, tactile buttons and jumpers. OLED profile (SH1106/SSD1306), physical wiring and USB port remain to be verified. See `firmware/HARDWARE.md`.
- Public testnet account and status of identity onboarding.
- Existing agent framework/repository for the first live integration.

## Repository

Confirmed shared origin: `git@kalki:kalkiyum/boop.git` (`kalkiyum/boop` on GitHub). The main checkout is `/Users/mac/Public/freelance/hackathon/boop`; implementation is in its linked Paradev worktree on branch `plan-boop-build-6f2ad749`. Both share the same Git configuration. SSH push access verified with foundation commit `9b19d4e` on November 24, 2026.
