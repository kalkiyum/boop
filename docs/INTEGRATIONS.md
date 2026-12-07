# Concordium integration

How Boop uses each piece of Concordium, with links to the specifications it follows.

## Node access

The laptop tools use `@concordium/web-sdk` 12.0.3 with the gRPC endpoint `grpc.testnet.concordium.com:20000` over TLS. Every tool checks the node's genesis hash against the pinned testnet hash before any other call, so a misconfigured node for another network is refused. Reads use finalized blocks.

```sh
npm run testnet:check                                   # network identity, finalized height
npm run testnet:check -- PUBLIC_ACCOUNT_ADDRESS         # balance and nonce
npm run testnet:check -- PUBLIC_ACCOUNT_ADDRESS DEVICE_PUBLIC_KEY_HEX   # is the device key on the account?
```

The device itself reads Concordium's public wallet-proxy (`wallet-proxy.testnet.concordium.com`) over HTTPS with pinned root certificates, for display only.

Sources: [node endpoint](https://docs.concordium.com/en/mainnet/tutorials/setup-env.html), [JavaScript SDK](https://github.com/Concordium/concordium-node-sdk-js), [network identifiers](https://docs.concordium.com/en/mainnet/technical-reference/caip-identifiers.html).

## Device key on the owner account

The device's Ed25519 public key is added as a second key (credential 0, key 1) to the owner's account with a key-update transaction, keeping a threshold of one. The device then signs:

- **transactions** from the owner account (owner payments, vault admin messages), and
- **account messages** (the daily permission, vault admin authorizations), which sellers and the vault verify against the owner's keys read from chain.

Removing the key from the account revokes the device everywhere. Steps: [DEVICE_ENROLLMENT.md](DEVICE_ENROLLMENT.md).

## Agent identity: CIS-8004

Each agent has a badge in Concordium's agent registry (CIS-8004, testnet instance `<12802,0>`; CIS-8 key bindings at `<12801,0>`). The badge is minted to the owner account, points to a hosted Agent Card whose hash is anchored on chain, and binds the agent's wallet with a signature from that wallet's key. Before accepting a payment, sellers check that the badge is active, owned by the owner account, bound to the paying wallet, and that the Agent Card matches its anchored hash.

The card carries the Verified by Concordium badge (the `concordium-badge/v1` A2A extension, added with the registry MCP server's `build_agent_badge`) and a second extension saying the agent's spending is supervised by a Boop device, naming the vault `<13267,0>`. Sellers then ask Concordium's [Agent Registry MCP server](https://agent-registry-mcp.concordium.com/mcp) for a second opinion (`token_address`, then `check_badge`). An invalid badge is refused; if the service cannot be reached the seller logs it and relies on its own on-chain check above. Concordium's verdict for our agent: [badge check](https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9VhVuktN1gB7miPMpj).

```sh
npm run testnet:check -- --registry                     # verify the registry deployment
npm run agent:register -- mint                          # each step is a dry run until --submit CODE
npm run agent:register -- card TOKEN AGENT card.json
npm run agent:register -- uri TOKEN https://…/card.json
npm run agent:register -- wallet TOKEN AGENT
npm run agent:register -- check TOKEN AGENT             # the seller-side check
```

Sources: [registry reference](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/index.html), [registration guide](https://docs.concordium.com/en/mainnet/how-to/integrations/agent-registry.html), [CIS-0](https://proposals.concordium.com/CIS/cis-0.html).

## Payments: x402 with sponsored CCD transfers

Agents buy from paid HTTP endpoints with the x402 v2 `exact` scheme for native CCD (`@x402/concordium` and `@x402/core` 2.32.0). The seller answers `402 Payment Required` with its price and account; the client signs a sponsored transfer with a memo derived from the request; the seller verifies it, adds the sponsor signature, submits it and serves the content after finalization. Agents therefore need no CCD for fees.

Who signs the transfer depends on the amount:

| Payment | Sender | Signed by |
| --- | --- | --- |
| Small | The vault contract (`pay` entrypoint) | The agent's wallet key, checked by the contract against today's permission |
| Medium / large / new payee | The owner account | The device, after a countdown or a hold |

Each `sender:nonce` settles at most once at the seller, and the seller records the settlement hash before submitting, so a repeat is redelivered rather than paid twice.

Sources: [Concordium x402 integration](https://docs.concordium.com/en/mainnet/how-to/integrations/x402-integration.html), [x402 exact scheme for Concordium](https://github.com/x402-foundation/x402/blob/c10069506f429ca1f729ffc38392fc2527a8f934/specs/schemes/exact/scheme_exact_concordium.md).

## The vault contract

`contracts/vault` is a Rust smart contract built with `concordium-std` 11, deployed on testnet at `<13267,0>`. Entrypoints:

- `activate`: install a daily permission signed by the device (the 175-byte envelope plus the device's account-message signature, verified against the owner account's key on chain).
- `pay`: an agent pays a listed payee with its Merkle leaf and proof; the contract checks every limit, then transfers.
- `admin`: pause, resume or recall all funds to the owner, authorized by a device signature with a nonce and a 10-minute expiry.
- deposits from the owner account.

```sh
npm run vault -- deploy            # deploy the module and create a vault
npm run vault -- status            # balance, pause state, active permission, spent today
npm run vault -- deposit 1 --submit
```

Every command that writes simulates first and submits only with `--submit`. Contract tests: `contracts/vault/tests/vault.rs`.

## On-chain anchors

The daily permission's commitment (`BOOP1 | epoch | envelope hash`) and the head of the hash-chained audit log are published with `RegisterData` transactions:

```sh
npm run audit:anchor && npm run audit:verify
```

An anchor proves what was recorded and by when, not that nothing was left out.

## Dependency note

npm reports two moderate advisories through the SDK's `uuid@8.3.2` dependency ([GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq), buffer bounds when a caller supplies a buffer). Boop never calls UUID generation with a buffer.
