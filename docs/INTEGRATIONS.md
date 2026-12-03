# Concordium integration research

Updated November 27, 2026. Read-only testnet node access and registry deployment are verified. Device enrollment and paid request settlement remain open during M1.

## Registry

The registry uses CIS-8004. Agent Cards are hosted documents whose raw-byte hashes are recorded on-chain. Native registration uses a Concordium owner account; external key bindings use CIS-8. Registration and card verification are separate from signing Boop permissions.

- [Registry reference](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/index.html)
- [Registration guide](https://docs.concordium.com/en/mainnet/how-to/integrations/agent-registry.html)

Concordium's hosted registry MCP `contract_info` tool returned the testnet
CIS-8004 instance `<12802,0>` and CIS-8 instance `<12801,0>`. The read-only
`npm run testnet:check -- --registry` command checks each contract name and
module reference against that deployment and calls `supports` at the same
finalized block on the genesis-pinned testnet node. Both checks passed at
height 51332536. [Deployment source](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/mcp-service.html),
[CIS-0 specification](https://proposals.concordium.com/CIS/cis-0.html),
[retained testnet report](evidence/2026-11-27-testnet-registry.json).

Registration remains M3 work. Use a native account first, register and resolve
a real agent, verify exact card bytes, and verify the owner binding. Confirm how
ownership changes and revocation affect cached authorization.

## Payments

Boop targets the x402 v2 `exact` scheme for native test CCD. The client signs
a Concordium V1 transfer naming the facilitator's fee payer as sponsor. The
seller sends the partially signed transaction to the facilitator, which
verifies it, adds the sponsor signature and awaits successful finalization.
[Pinned x402 scheme](https://github.com/x402-foundation/x402/blob/c10069506f429ca1f729ffc38392fc2527a8f934/specs/schemes/exact/scheme_exact_concordium.md),
[reference implementation](https://github.com/x402-foundation/x402/tree/c10069506f429ca1f729ffc38392fc2527a8f934/typescript/packages/mechanisms/concordium).

- [Concordium x402 integration](https://docs.concordium.com/en/mainnet/how-to/integrations/x402-integration.html)
- [Concordium JavaScript SDK source](https://github.com/Concordium/concordium-node-sdk-js)

The offline vector in `packages/concordium/test/sponsored-ccd.test.ts` verifies
the SDK's V1 header, transfer payload and signing digest for a synthetic
50,000 microCCD payment. The device must reconstruct these bytes after checking
sender, sponsor, recipient, amount, nonce, expiry and energy. The wire digest
has no genesis field, so Boop must constrain the signer to an independently
verified testnet-only enrollment and trusted testnet state. The hold and OLED
demo tests exercise a separate signature format.
[Protocol update 10](https://proposals.concordium.com/updates/P10.html).

The default x402 facilitator's live `/supported` response on November 27
advertised no Concordium network. Locate a testnet facilitator that explicitly
advertises this network and a fee payer, or run the reference facilitator with
a dedicated testnet sponsor. Its signer interface accepts a separate account
signer. Verify a successful finalized transfer including sponsor, sender,
recipient, asset and amount, and bind each transaction to a single paid request
before releasing content. [Capability endpoint](https://x402.org/facilitator/supported).

The official `@x402/concordium@2.32.0` npm package (deps `@x402/core`,
`@concordium/web-sdk ^12`) provides client, server and facilitator for the
exact sponsored-CCD scheme; its facilitator verifies nine rules, adds the
sponsor signature and waits for finalization. User approved running it locally
with a dedicated throwaway sponsor account whose exported key stays on this
host. Plan: facilitator (sponsor account) + local paid resource (payTo = main
account) + client whose sender signature comes from the ESP32 key at
credential 0/key 1 via a custom `AccountSigner`. Package inspected from an
isolated `npm pack` only; not yet installed.

### Agent purchase (M3)

Public setup is `config/testnet.json`; keys stay in `~/boop-secrets` and each process reads only its own.

1. `npm run agent:register -- mint|card|uri|wallet|check ...`: CIS-8004 identity. Dry run unless `--submit CODE`.
2. `npm run bundle:activate -- PORT policies/FILE.json`: v2 bundle naming the wallet and badge.
3. `npm run agent:topup -- PORT BUNDLE.json AGENT [--plan]`
4. `npm run seller`: paid service, holds only the sponsor key.
5. `npm run agent:buy -- BUNDLE.json AGENT` (no model), or an existing agent through MCP: `claude -p "..." --mcp-config FILE --strict-mcp-config --tools "" --allowedTools "mcp__boop__*"` with `tsx scripts/agent-mcp.ts BUNDLE.json AGENT` as the server. The model sees no key and cannot choose payee, amount or URL.

State lives in gitignored `.boop-state/`. Do not delete it while a payment or top-up is open.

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

Next integration gates: proof of account control, device payment-key enrollment distinct from the demo key, exact transaction reconstruction and fee/nonce/expiry enforcement, and verified x402 settlement. Never import an owner's root key into a host file.
