// No-press bundle and payment cases with host-computed expectations.
// Usage: npx tsx scripts/hardware-bundle-cases.ts pre NEWEST_EPOCH NEWEST_ISSUED_AT > cases.json  (no usable bundle)
//        npx tsx scripts/hardware-bundle-cases.ts active docs/evidence/BUNDLE.json NEXT_NONCE > cases.json
//        .venv/bin/python scripts/hardware-pay-check.py PORT cases.json
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { AccountAddress, CcdAmount, SequenceNumber, TransactionExpiry } from '@concordium/web-sdk';
import { AccountTransactionV1, Transaction } from '@concordium/web-sdk/transactions';
import { buildBundle, encodeEnvelope, encodeLeaf, envelopeHash, type AgentLeaf } from '../packages/protocol/src/bundle.js';
import { accountHex, DEVICE_KEY, OWNER_ACCOUNT, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { TESTNET_GENESIS } from '../packages/concordium/src/network.js';

const M = '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj';
const owner = accountHex(OWNER_ACCOUNT);
const api = { address: accountHex(M), label: 'Boop demo API' };
const leaf = (agentId: string, perPaymentCap = 50_000n, payees = [api]): AgentLeaf => ({
  agentId, wallet: createHash('sha256').update(agentId).digest('hex'), badge: 7n, dailyCap: 200_000n, perPaymentCap, walletCap: 100_000n, payees,
});
const leafCmd = (l: AgentLeaf) => `bundle-leaf ${encodeLeaf(l, owner).toString('hex')}`;
const raw = (l: AgentLeaf) => encodeLeaf(l, owner).toString('hex');
const ERR = (code: string) => `BOOP_ERROR ${code}`;
type Case = { cmd: string; expect: string };

function staged(epoch: bigint, issuedAt: bigint, leaves: AgentLeaf[]): { cases: Case[]; hash: string; root: string } {
  const bundle = buildBundle({
    genesis: TESTNET_GENESIS, owner, deviceKey: DEVICE_KEY, epoch, issuedAt, expiresAt: issuedAt + 3600n, totalBudget: 500_000n,
  }, leaves);
  const pages = 1 + leaves.reduce((n, l) => n + 2 + l.payees.length, 0);
  const hash = envelopeHash(encodeEnvelope(bundle.envelope));
  return {
    hash, root: bundle.envelope.root,
    cases: [
      { cmd: `bundle-begin ${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 ${leaves.length}`, expect: 'BOOP_BUNDLE_READY' },
      ...leaves.map((l, i) => ({ cmd: leafCmd(l), expect: `BOOP_BUNDLE_LEAF ${i + 1}` })),
      { cmd: `bundle-commit ${bundle.envelope.root}`, expect: `BOOP_BUNDLE_PENDING ${hash} pages=${pages}` },
      { cmd: 'cancel', expect: 'BOOP_STATUS Cancelled' },
    ],
  };
}

function common(epoch: bigint, issuedAt: bigint): Case[] {
  const begin = (fields: string) => `bundle-begin ${fields}`;
  const ok = staged(epoch, issuedAt, [leaf('alpha'), leaf('beta'), leaf('gamma')]);
  const modified = Buffer.from(raw(leaf('beta')), 'hex');
  modified[modified.length - 1] = modified[modified.length - 1]! ^ 1; // "Boop demo APH": still a valid leaf
  return [
    { cmd: 'bundle-leaf 00', expect: ERR('no_bundle_staged') },
    { cmd: 'bundle-commit ' + '00'.repeat(32), expect: ERR('no_bundle_staged') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 86401n} 500000 1`), expect: ERR('bundle_window') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt} 500000 1`), expect: ERR('bundle_window') },
    { cmd: begin(`${epoch} ${issuedAt} 4294967296 500000 1`), expect: ERR('bundle_window') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 10000001 1`), expect: ERR('bundle_budget') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 5`), expect: ERR('bundle_leaves') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 0`), expect: ERR('bundle_leaves') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 0500000 1`), expect: ERR('invalid_bundle') },
    // Duplicate and unsorted agents.
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 2`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: leafCmd(leaf('alpha')), expect: 'BOOP_BUNDLE_LEAF 1' },
    { cmd: leafCmd(leaf('alpha')), expect: ERR('bundle_duplicate_agent') },
    { cmd: leafCmd(leaf('beta')), expect: ERR('no_bundle_staged') }, // error aborted staging
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 2`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: leafCmd(leaf('beta')), expect: 'BOOP_BUNDLE_LEAF 1' },
    { cmd: leafCmd(leaf('alpha')), expect: ERR('bundle_order') },
    // Malformed leaves (encoded by hand so the host library cannot refuse them).
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).replace(/^0205616c706861/, '0205416c706861'), expect: ERR('bundle_agent_id') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).replace('000000000000c350', '00000000000f4241'), expect: ERR('bundle_limits') }, // per-payment > 1 CCD
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 100000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: leafCmd(leaf('alpha')), expect: ERR('bundle_limits') }, // daily 0.2 > total 0.1
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).slice(0, -2) + '7e', expect: ERR('bundle_label') }, // "~"
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).replace(api.address, owner), expect: ERR('bundle_payees') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')) + '00', expect: ERR('bundle_leaf_format') },
    // v2 wallet rules.
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf 01' + raw(leaf('alpha')).slice(2), expect: ERR('bundle_leaf_format') }, // v1 version byte
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).replace(leaf('alpha').wallet, owner), expect: ERR('bundle_wallet') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).replace(leaf('alpha').wallet, api.address), expect: ERR('bundle_payees') },
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).replace('00000000000186a0', '000000000000c34f'), expect: ERR('bundle_limits') }, // wallet cap < each
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: 'bundle-leaf ' + raw(leaf('alpha')).replace('00000000000186a0', '0000000000030d41'), expect: ERR('bundle_limits') }, // wallet cap > day
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 2`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: leafCmd(leaf('alpha')), expect: 'BOOP_BUNDLE_LEAF 1' },
    { cmd: leafCmd({ ...leaf('beta'), wallet: leaf('alpha').wallet }), expect: ERR('bundle_wallet') },
    // Modified entry: device-computed root differs from the expected root.
    { cmd: begin(`${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 3`), expect: 'BOOP_BUNDLE_READY' },
    { cmd: leafCmd(leaf('alpha')), expect: 'BOOP_BUNDLE_LEAF 1' },
    { cmd: `bundle-leaf ${modified.toString('hex')}`, expect: 'BOOP_BUNDLE_LEAF 2' },
    { cmd: leafCmd(leaf('gamma')), expect: 'BOOP_BUNDLE_LEAF 3' },
    { cmd: `bundle-commit ${ok.root}`, expect: ERR('bundle_root_mismatch') },
    // Unmodified 3-leaf bundle: device envelope hash equals the host's.
    ...ok.cases,
  ];
}

const [phase, bundlePath, nextNonce] = process.argv.slice(2);
let cases: Case[];
if (phase === 'pre' && bundlePath && nextNonce) {
  // The stored bundle (if any) is unusable, e.g. an older format, but its epoch
  // and issue time still bound the next activation.
  const newest = BigInt(bundlePath), newestIssued = BigInt(nextNonce);
  cases = [
    { cmd: 'bundle', expect: 'BOOP_BUNDLE none' },
    { cmd: `pay researcher ${owner} ${accountHex(M)} ${accountHex(M)} 50000 7 1800000000`, expect: ERR('no_bundle') },
    { cmd: `fund researcher ${owner} ${accountHex(M)} 50000 7 1800000000`, expect: ERR('no_bundle') },
    { cmd: `fund researcher ${owner} ${accountHex(M)} ${accountHex(M)} 50000 7 1800000000`, expect: ERR('invalid_payment') }, // no recipient accepted
    { cmd: `pay researcher ${owner} ${accountHex(M)} 50000 7 1800000000`, expect: ERR('invalid_payment') },
    ...(newest > 0n ? [
      { cmd: `bundle-begin ${newest} ${newestIssued} ${newestIssued + 3600n} 500000 1`, expect: ERR('bundle_superseded') },
      { cmd: `bundle-begin ${newest + 1n} ${newestIssued - 1n} ${newestIssued + 3600n} 500000 1`, expect: ERR('bundle_stale') },
    ] : []),
    ...common(newest + 1n, newestIssued),
    { cmd: 'bundle', expect: 'BOOP_BUNDLE none' },
  ];
} else if (phase === 'active' && bundlePath && nextNonce) {
  const file = JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile;
  const epoch = BigInt(file.epoch), issuedAt = BigInt(file.issuedAt), expiresAt = BigInt(file.expiresAt);
  const nonce = BigInt(nextNonce);
  const pay = (agent: string, recipient: string, amount: bigint, expiry: bigint) =>
    `pay ${agent} ${owner} ${accountHex(M)} ${recipient} ${amount} ${nonce} ${expiry}`;
  const expiry = expiresAt - 60n;
  const digest = Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(
    Transaction.transfer({ toAddress: AccountAddress.fromBase58(M), amount: CcdAmount.fromMicroCcd(50_000n) })
      .addMetadata({ sender: AccountAddress.fromBase58(OWNER_ACCOUNT), nonce: SequenceNumber.create(nonce), expiry: TransactionExpiry.fromEpochSeconds(expiry) })
      .addSponsor(AccountAddress.fromBase58(M)).build()))).toString('hex');
  const researcher = file.agents.find((a) => a.agentId === 'researcher')!;
  const cap = BigInt(researcher.perPaymentCap), walletCap = BigInt(researcher.walletCap);
  const wallet = AccountAddress.fromBuffer(Uint8Array.from(Buffer.from(researcher.wallet, 'hex')).buffer);
  const fund = (agent: string, amount: bigint, at: bigint) => `fund ${agent} ${owner} ${accountHex(M)} ${amount} ${nonce} ${at}`;
  const fundDigest = Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(
    Transaction.transfer({ toAddress: wallet, amount: CcdAmount.fromMicroCcd(50_000n) })
      .addMetadata({ sender: AccountAddress.fromBase58(OWNER_ACCOUNT), nonce: SequenceNumber.create(nonce), expiry: TransactionExpiry.fromEpochSeconds(expiry) })
      .addSponsor(AccountAddress.fromBase58(M)).build()))).toString('hex');
  cases = [
    { cmd: pay('nobody', accountHex(M), 50_000n, expiry), expect: ERR('agent_not_allowed') },
    { cmd: pay('researcher', '5a'.repeat(32), 50_000n, expiry), expect: ERR('payee_not_allowed') },
    { cmd: pay('researcher', accountHex(M), cap + 1n, expiry), expect: ERR('amount_limit') },
    { cmd: pay('researcher', accountHex(M), 50_000n, expiresAt + 1n), expect: ERR('lease_expired') },
    { cmd: pay('researcher', accountHex(M), 50_000n, issuedAt - 1n), expect: ERR('lease_expired') },
    { cmd: pay('researcher', accountHex(M), 50_000n, expiry), expect: `BOOP_PAY_PENDING ${digest} ${M} ${M}` },
    { cmd: 'cancel', expect: 'BOOP_STATUS Cancelled' },
    // Top-ups: the recipient comes from the device's own bundle.
    { cmd: fund('nobody', 50_000n, expiry), expect: ERR('agent_not_allowed') },
    { cmd: fund('researcher', walletCap + 1n, expiry), expect: ERR('amount_limit') },
    { cmd: fund('researcher', 50_000n, expiresAt + 1n), expect: ERR('lease_expired') },
    { cmd: `${fund('researcher', 50_000n, expiry)} 1`, expect: ERR('invalid_payment') },
    { cmd: fund('researcher', 50_000n, expiry), expect: `BOOP_PAY_PENDING ${fundDigest} ${AccountAddress.toBase58(wallet)} ${M}` },
    { cmd: 'cancel', expect: 'BOOP_STATUS Cancelled' },
    // Paying the wallet through the payee path is still refused.
    { cmd: pay('researcher', researcher.wallet, 50_000n, expiry), expect: ERR('payee_not_allowed') },
    // Superseded and stale bundles.
    { cmd: `bundle-begin ${epoch} ${issuedAt} ${issuedAt + 3600n} 500000 1`, expect: ERR('bundle_superseded') },
    { cmd: `bundle-begin 0 ${issuedAt} ${issuedAt + 3600n} 500000 1`, expect: ERR('bundle_superseded') },
    { cmd: `bundle-begin ${epoch + 1n} ${issuedAt - 1n} ${issuedAt + 3600n} 500000 1`, expect: ERR('bundle_stale') },
    ...common(epoch + 1n, issuedAt),
  ];
} else {
  throw new Error('Usage: hardware-bundle-cases.ts pre NEWEST_EPOCH NEWEST_ISSUED_AT | active BUNDLE.json NEXT_NONCE');
}
console.log(JSON.stringify(cases));
