# Concordium integration research

Updated November 25, 2026. Read-only testnet node access is verified; contract deployments, account onboarding and payment payloads still require validation during M1. Never copy mainnet addresses into testnet configuration.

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

- ESP32-S3 N16R8 and MAX98357A now confirmed; user reconfirmed the board, tactile buttons and jumpers. SH1106 OLED, GPIO8/9 wiring, GPIO4 button and COM USB port are confirmed. See `firmware/HARDWARE.md`.
- Funded testnet account and browser extension connection verified November 27. Finalized account keys were read and the ESP32 key is absent. See `docs/DEVICE_ENROLLMENT.md` for the enrollment blocker and evidence.
- Existing agent framework/repository for the first live integration.

## Repository

Confirmed shared origin: `git@kalki:kalkiyum/boop.git` (`kalkiyum/boop` on GitHub). The main checkout is `/Users/mac/Public/freelance/hackathon/boop`; implementation is in its linked Paradev worktree on branch `plan-boop-build-6f2ad749`. Both share the same Git configuration. SSH push access verified with foundation commit `9b19d4e` on November 24, 2026.

## Verified SDK and node access — November 25

Pinned `@concordium/web-sdk@12.0.3`. `npm run testnet:check` uses the SDK Node gRPC client with TLS at `grpc.testnet.concordium.com:20000`, a 15-second RPC timeout and a 40-second overall process bound. It rejects any genesis hash other than the pinned full testnet hash before any account lookup. Optional public account lookup uses the same finalized block as the report. No signing, key loading or submission is implemented.

Live evidence: `docs/evidence/2026-11-25-testnet-node.json`. Node returned protocol version 10, finalized height 51246015 and the expected genesis hash. Timestamp is UTC; filename/session date is India time. This proves node access, not account onboarding, payment settlement or registry availability. Optional account lookup was exercised successfully November 27; see docs/evidence/2026-11-27-testnet-account.json.

Sources: [official node endpoint](https://docs.concordium.com/en/mainnet/tutorials/setup-env.html), [official SDK](https://github.com/Concordium/concordium-node-sdk-js), [network identifiers](https://docs.concordium.com/en/mainnet/technical-reference/caip-identifiers.html), [full testnet genesis hash](https://namespaces.chainagnostic.org/ccd/caip2).

Dependency audit: npm reports two moderate findings through the SDK's `uuid@8.3.2` dependency ([GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq), buffer bounds in UUID generation when a caller provides a buffer). This preflight does not call UUID generation. No forced downgrade or untested major override was applied; reassess before expanding SDK use.

Next integration gates: proof of account control, device payment-key enrollment distinct from the demo key, exact transaction reconstruction and fee/nonce/expiry enforcement, usable testnet registry deployment, and verified x402 settlement. Never import an owner's root key into a host file.
