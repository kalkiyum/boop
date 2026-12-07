# Boop architecture and protocol boundaries

## Components

ESP32 owns the root spending key, trusted policy state, physical approval and transaction signatures. The TypeScript coordinator prepares requests, transports messages, submits signed transactions and reconciles results. Agents control only explicitly funded allowance wallets. Sellers check identity, signed permission membership and payment settlement. The supervisor serves a local dashboard and keeps request records and the hash-chained audit log in local JSON stores (`.boop-state/`).

The first transport is USB serial, followed by an outbound Wi-Fi connection. The host and relay are not trusted to authorize spending. HTTPS chain queries still introduce trust in the configured node or indexer; this prototype is not a light client.

## Permission draft v1

`Permission` is defined in `packages/protocol/src/policy.ts`. Timestamps are integer Unix seconds. Amounts are canonical unsigned decimal strings, calculated with bigint, bounded to uint64. Payees are exact identifiers, not display names or categories. Production integration must resolve those identifiers to validated chain addresses. Allowlist membership is mandatory even when explicit approval is requested.

`permissionBytes` encodes a fixed-order UTF-8 JSON tuple with a Boop domain prefix. Payee IDs use ASCII and sort lexicographically. No floating point money or caller-dependent JSON property ordering. This encoding is a draft internal permission protocol, not the Concordium transaction encoding. Firmware must reproduce exact golden vectors before use. Unknown object properties do not become signed authority.

Unattended cap is a cumulative budget, auto cap is a per-payment threshold, supervised cap is a per-payment threshold, and daily cap is a hard aggregate limit across all tiers. Explicit approval never bypasses daily cap or scope. Changing these requires a new device-confirmed policy.

## Payments: countdown, hold and request records (bundle v3)

Bundle v3 (`boop:bundle:v3`, `boop:leaf:v3`) adds two per-payment thresholds per agent. Payments up to the unattended cap come from the agent's own wallet; up to the countdown cap the owner pays unless the button is touched within 15 s; up to the per-payment cap the owner must hold the button 1.5 s. A tap never approves. Top-ups and replacement nonces always need a hold. Older bundles no longer decode.

- **Countdowns are limited.** Allowed only after an idle press or a hold approval, three in a row at most, never after boot, and never after a veto or decline until the next idle press or hold. Payments in the countdown range then need a hold instead.
- **One request, one signature.** The payment memo is the 32-byte request id. The device stores a record before showing the request and again before signing; spend is the sum of approved records, so a signed payment keeps its reservation. A repeat returns the stored result with the same signature; changed content is `request_conflict`; a veto, decline, timeout or reboot is final. A veto is checked again after signing and before the signature leaves the device.
- **Supervisor.** Holds the serial port and no key. Agents authenticate with a wallet-signed message; only the chain decides settlement; a missing device means refused, never queued. A request whose agent never reports a hash stays `unknown` and stays counted.
- **Audit.** Each stored change becomes a hash-chained entry. `audit:anchor`, a separate tool with the publisher key, registers the newest hash on chain, fixing all earlier entries. This proves what was kept, not that nothing was left out; requests refused before being stored (bad signature, unknown agent) and agent wallet payments are not in it. The dashboard is read-only and local.
- **Link.** The host sends chain time every 2 s; 6 s of silence drops a waiting request. If the host dies within those 6 s a countdown can still complete; the signature is then stored, counted and returned on reconnect (observed live).

Limits: chain time is host-reported (the chain enforces the real expiry); a button that fails after the last press is only bounded by the run of three; a malicious host can mint new request ids, bounded by the caps; 32 request records per epoch, also used by cancelled requests. The device signature is one of two keys on a 1-of-2 account, so this is not exclusive custody.

## Vault: agent money held by a contract the device controls

`contracts/vault` (`boop_vault`) on testnet at `<13267,0>`. The owner deposits CCD. Each day the device's signed permission envelope (the same 175 bytes as the bundle) is submitted to `activate`; the contract checks the device's account-message signature against the owner account's credential 0 key 1 on chain. An agent calls `pay` with its leaf, Merkle proof, payee, amount and request id; the contract checks proof against the active root, payee list, auto cap, the agent's vault allowance for the day (the smaller of its daily cap and its wallet cap, "Wallet refilled to" on the page: what its own wallet could have held for unattended spending), the total day budget, validity time and pause, then transfers from its balance. The seller sponsors the transaction (agent pays no fee) and accepts it only if it pays this seller from this vault. The device signs `admin` messages (pause, resume, recall) and sends them itself from the owner account through wallet-proxy, after a hold. It also sends `activate` with each permission it published, once that is on chain (no second hold). While paused, nothing pays from the vault and the device refuses owner payments too. Laptop side: `packages/concordium/src/vault.ts`, `npm run vault`, agents with `"payFrom": "vault"`.

## Agent wallets and purchases (bundle v2)

Bundle v2 (`boop:bundle:v2`, `boop:leaf:v2`) adds three values to each leaf: the agent's own wallet, its CIS-8004 badge id and a wallet balance cap. Order per-payment cap ≤ wallet cap ≤ daily cap, wallet cap ≤ 1 CCD; a wallet cannot be the owner, its own payee or shared. v1 bundles no longer decode, so the earliest evidence files verify only with the code of their time. The rest of the v1 description below still holds.

- **Two ways to pay.** An unattended agent pays from its own wallet with its own key. An owner payment is still a device press. Sellers accept either sender and nothing else.
- **Top-up.** The device command `fund` has no recipient field: it pays only the wallet in the stored leaf, at most the wallet cap, counted against the agent and total budgets, after a press. The host tops up to the cap from a finalized balance and never adds a fixed allowance. One open record per agent is stored before the device signs and before submission; a timeout never releases it, only a finalized result or a finalized block past the expiry. A lost submission is repeated with identical bytes. Transfers are sponsored, so the wallet needs no fee headroom.
- **Agent.** Checks signature, commitment, expiry, payee, caps, its daily ledger and balance before signing, stores the payment before sending it, and resumes an unresolved payment rather than signing another. It confirms settlement on chain by request memo instead of trusting the receipt; once its nonce is used the amount stays counted.
- **Seller.** Checks, in order: signed permission and expiry, payment scope, commitment, on-chain badge (active, right owner, right wallet) and the Agent Card's anchored hash and identity, then a second opinion from Concordium's Agent Registry MCP server (`check_badge`, refused if invalid, logged and skipped if unreachable), then the x402 payment. Each `sender:nonce` settles at most once; the settlement hash is recorded before submission and a repeat of the same payment is redelivered. Agent payments carry a memo derived from the seller's request id.

Limits: the device cannot see balances, so a lying host could overfill a wallet up to the agent's daily cap. A wallet funded earlier keeps its balance after its lease ends; the seller check, not the chain, refuses the expired agent, so the exposure is the wallet cap towards recipients that do not check Boop. The per-day ledger is kept by the agent host. The seller's epoch memory is its own.

## Daily permission bundle: encoding and signing

`packages/protocol/src/bundle.ts` and the firmware share one binary encoding. One leaf per agent: agent id, daily cap, per-payment cap and 1–3 payees (32-byte account, label). Leaf hash `SHA256(0x00|"boop:leaf:v1"|leaf)`, node `SHA256(0x01|l|r)`, odd node promoted, at most 4 leaves sorted by agent id. The 175-byte envelope binds domain, testnet genesis, owner account, device key, epoch, issue/expiry (at most one day), total budget, leaf count and root.

The host streams leaves; the device parses, validates and hashes them itself and compares its root with the expected one, so the review screens never show host-supplied summaries. After every page is shown and the owner presses, the device stores the bundle, starts that epoch's spend at zero and signs `SHA256(owner|8 zero bytes|envelope)`, Concordium's account-message digest, which cannot be a transaction digest. Sellers verify it with the owner's finalized on-chain keys; this is the owner/device binding and fails if the owner removes the device key or raises the threshold. A RegisterData commitment publishes `BOOP1|epoch|envelope hash`.

Payments name an agent; the device checks payee membership, per-payment cap, agent and total spend (reserved in NVS before signing, never released) and requires transaction expiry within the bundle window, so the chain rejects any authorized payment after the lease ends even though the device has no clock. Epochs and issue times never decrease, across restarts.

## Enforcement and state

The `packages/protocol` evaluator classifies trusted, verified inputs only. Badge checks, reservations, countdowns and submission live in the firmware, seller and supervisor described above.

Before evaluating, the caller must verify device-to-owner binding, active signed bundle, Merkle membership, request authentication and chain-derived payee status. The agent cannot choose `payeeVerified`, `deviceOnline`, timestamps or spending counters.

The enforcing component must atomically reserve a request against agent and fleet budgets and persist its ID before signing. Replayed IDs with changed content fail. Repeated delivery with the same content returns the existing result. Signed but unconfirmed payments keep reservations until settlement or provable invalidation; a timeout alone cannot release funds. Account nonces and lease epochs persist across reconnects and restarts.

Planned states: received → validated → reserved → awaiting veto/explicit approval → signed → submitted → confirmed. Vetoed, rejected and expired are terminal before signing. Submission uncertainty requires reconciliation, not automatic retry with a new payment. The device checks all limits and request expiry again at signing time. Physical veto wins a countdown race until signature creation.

Payment authorization must bind network, asset, sender, recipient, amount, request/lease ID, expiry, transaction nonce and relevant fees. Firmware must parse/reconstruct supported payment transactions, not blindly sign a host-supplied digest. Lease signatures and transaction signatures use distinct encodings/domains.

## Funding and trust limits

Allowance wallets contain at most the allocated unattended balance plus documented fee headroom. Renewal tops up to a cap and records an idempotency key. Renewal does not cancel funds already in wallets. A malicious agent can transfer those funds to a non-participating recipient; seller policy does not provide global on-chain enforcement.

One daily human approval does not imply one total chain transaction: funding, settlement and audit anchoring may each need transactions. One owner does not automatically grant every agent a registry badge; registration and ownership must be established through supported interfaces.

On-chain audit commitments authenticate retained records, not completeness of reporting. A compromised agent can omit attempts and a compromised relay can suppress messages. Unknown identity status blocks unattended/supervised approval. Out-of-scope payees are not paid alone. An agent with a supervisor may ask the device to pay an unlisted payee once: owner account, hold only (no countdown), full address on the OLED, per-payment hold limit and day budgets unchanged, never the owner or any agent wallet. The vault still pays listed payees only.

## Hardware safety and recovery

No private root key in a host environment file. Do not claim flash encryption, secure boot or secure-element guarantees until actually configured and verified. Do not burn irreversible eFuses during initial bring-up. Device replacement/recovery and key rotation remain production design work.
