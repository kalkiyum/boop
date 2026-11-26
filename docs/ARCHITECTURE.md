# Boop architecture and protocol boundaries

## Components

ESP32 owns the root spending key, trusted policy state, physical approval and transaction signatures. The TypeScript coordinator prepares requests, transports messages, submits signed transactions and reconciles results. Agents control only explicitly funded allowance wallets. Sellers check identity, signed permission membership and payment settlement. A small React dashboard will display this state; SQLite will persist coordinator requests and audit records.

The first transport is USB serial, followed by an outbound Wi-Fi connection. The host and relay are not trusted to authorize spending. HTTPS chain queries still introduce trust in the configured node or indexer; this prototype is not a light client.

## Permission draft v1

`Permission` is defined in `packages/protocol/src/policy.ts`. Timestamps are integer Unix seconds. Amounts are canonical unsigned decimal strings, calculated with bigint, bounded to uint64. Payees are exact identifiers, not display names or categories. Production integration must resolve those identifiers to validated chain addresses. Allowlist membership is mandatory even when explicit approval is requested.

`permissionBytes` encodes a fixed-order UTF-8 JSON tuple with a Boop domain prefix. Payee IDs use ASCII and sort lexicographically. No floating point money or caller-dependent JSON property ordering. This encoding is a draft internal permission protocol, not the Concordium transaction encoding. Firmware must reproduce exact golden vectors before use. Unknown object properties do not become signed authority.

Unattended cap is a cumulative budget, auto cap is a per-payment threshold, supervised cap is a per-payment threshold, and daily cap is a hard aggregate limit across all tiers. Explicit approval never bypasses daily cap or scope. Changing these requires a new device-confirmed policy.

## Enforcement and state

The current evaluator classifies trusted, verified inputs. It does not verify a badge, authenticate an agent, reserve funds, handle a countdown, or submit a transaction. Those are subsequent milestones.

Before evaluating, the caller must verify device-to-owner binding, active signed bundle, Merkle membership, request authentication and chain-derived payee status. The agent cannot choose `payeeVerified`, `deviceOnline`, timestamps or spending counters.

The enforcing component must atomically reserve a request against agent and fleet budgets and persist its ID before signing. Replayed IDs with changed content fail. Repeated delivery with the same content returns the existing result. Signed but unconfirmed payments keep reservations until settlement or provable invalidation; a timeout alone cannot release funds. Account nonces and lease epochs persist across reconnects and restarts.

Planned states: received → validated → reserved → awaiting veto/explicit approval → signed → submitted → confirmed. Vetoed, rejected and expired are terminal before signing. Submission uncertainty requires reconciliation, not automatic retry with a new payment. The device checks all limits and request expiry again at signing time. Physical veto wins a countdown race until signature creation.

Payment authorization must bind network, asset, sender, recipient, amount, request/lease ID, expiry, transaction nonce and relevant fees. Firmware must parse/reconstruct supported payment transactions, not blindly sign a host-supplied digest. Lease signatures and transaction signatures use distinct encodings/domains.

## Funding and trust limits

Allowance wallets contain at most the allocated unattended balance plus documented fee headroom. Renewal tops up to a cap and records an idempotency key. Renewal does not cancel funds already in wallets. A malicious agent can transfer those funds to a non-participating recipient; seller policy does not provide global on-chain enforcement.

One daily human approval does not imply one total chain transaction: funding, settlement and audit anchoring may each need transactions. One owner does not automatically grant every agent a registry badge; registration and ownership must be established through supported interfaces.

On-chain audit commitments authenticate retained records, not completeness of reporting. A compromised agent can omit attempts and a compromised relay can suppress messages. Unknown identity status blocks unattended/supervised approval. Out-of-scope payees are blocked rather than offered a scope-bypassing approval button.

## Hardware safety and recovery

No private root key in a host environment file. Do not claim flash encryption, secure boot or secure-element guarantees until actually configured and verified. Do not burn irreversible eFuses during initial bring-up. Device replacement/recovery and key rotation remain production design work.
