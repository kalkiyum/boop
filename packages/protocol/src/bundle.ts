import { createHash } from 'node:crypto';

// Daily permission bundle v3. Binary, fixed-order, big-endian; the firmware
// (firmware/src/main.cpp) reproduces these bytes exactly. One leaf per agent.
//
// leaf     = 0x03 | u8 len | agentId | 32 wallet account | u64 badge token id
//            | u64 dailyCap | u64 perPaymentCap | u64 walletCap
//            | u64 autoCap | u64 supervisedCap
//            | u8 n | n x (32 payee address | u8 len | label)
// v2 added the agent's own unattended wallet, its CIS-8004 badge and the most
// that one top-up may move. v3 splits the per-payment limit by who approves:
// the agent itself (autoCap), the owner by not vetoing a countdown
// (supervisedCap, 0 = never) or the owner by holding the button
// (perPaymentCap). Older bundles are not accepted.
// leafHash = SHA256(0x00 | "boop:leaf:v3" | leaf)
// node     = SHA256(0x01 | left | right); an odd last node is promoted as is
//            (the leaf count is committed in the envelope)
// envelope = "boop:bundle:v3" | 32 genesis | 32 owner account | 32 device key
//            | u64 epoch | u64 issuedAt | u64 expiresAt | u64 totalBudget
//            | u8 leafCount | 32 root
// The device signs the envelope as a Concordium account message for the owner
// account: SHA256(owner | 8 zero bytes | envelope), so it can never be a
// transaction digest and sellers verify it against the owner's on-chain keys.

export const BUNDLE_DOMAIN = 'boop:bundle:v3';
export const LEAF_DOMAIN = 'boop:leaf:v3';
export const MAX_LEAVES = 4;
export const MAX_PAYEES = 3;
export const MAX_LIFETIME_SECONDS = 86_400;
/** Device hard ceilings; a bundle cannot raise them. */
export const MAX_PER_PAYMENT = 1_000_000n; // 1 test CCD
export const MAX_TOTAL_BUDGET = 10_000_000n; // 10 test CCD

const AGENT_ID = /^[a-z0-9-]{1,16}$/;
const LABEL = /^[A-Za-z0-9 .-]{1,16}$/;
const HEX32 = /^[0-9a-f]{64}$/;
const U64_MAX = 0xffffffffffffffffn;

export interface Payee { address: string; label: string } // address: 32-byte hex
export interface AgentLeaf {
  agentId: string;
  wallet: string; // 32-byte hex account the agent itself controls
  badge: bigint; // CIS-8004 token id
  dailyCap: bigint; // microCCD the owner account may spend for this agent, top-ups included
  perPaymentCap: bigint; // owner payment, approved by a hold on the device
  walletCap: bigint; // unattended balance cap; also the most one top-up may move
  autoCap: bigint; // one payment from the agent's own wallet
  supervisedCap: bigint; // owner payment after an unvetoed countdown; 0 disables it
  payees: Payee[]; // sorted by address, unique
}
export interface Envelope {
  genesis: string;
  owner: string; // 32-byte account hex
  deviceKey: string;
  epoch: bigint;
  issuedAt: bigint; // Unix seconds
  expiresAt: bigint;
  totalBudget: bigint;
  leafCount: number;
  root: string;
}

function sha256(...parts: Uint8Array[]): Buffer {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
}
function u64(value: bigint): Buffer {
  if (value < 0n || value > U64_MAX) throw new Error('u64 out of range');
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
}
function hex32(value: string, what: string): Buffer {
  if (!HEX32.test(value)) throw new Error(`${what} must be 32-byte lowercase hex`);
  return Buffer.from(value, 'hex');
}

export function validateLeaf(leaf: AgentLeaf, owner: string): void {
  if (!AGENT_ID.test(leaf.agentId)) throw new Error('Invalid agent id');
  if (leaf.perPaymentCap < 1n || leaf.perPaymentCap > MAX_PER_PAYMENT) throw new Error('Per-payment cap out of range');
  if (leaf.dailyCap < leaf.perPaymentCap || leaf.dailyCap > MAX_TOTAL_BUDGET) throw new Error('Daily cap out of range');
  if (leaf.autoCap < 1n || leaf.autoCap > leaf.perPaymentCap) throw new Error('Unattended cap out of range');
  if (leaf.supervisedCap < 0n || leaf.supervisedCap > leaf.perPaymentCap) throw new Error('Supervised cap out of range');
  if (leaf.walletCap < leaf.autoCap || leaf.walletCap > leaf.dailyCap || leaf.walletCap > MAX_PER_PAYMENT) throw new Error('Wallet cap out of range');
  hex32(leaf.wallet, 'Agent wallet');
  if (leaf.wallet === owner) throw new Error('Owner account cannot be an agent wallet');
  if (leaf.badge < 0n || leaf.badge > U64_MAX) throw new Error('Badge token id out of range');
  if (leaf.payees.length < 1 || leaf.payees.length > MAX_PAYEES) throw new Error('Payee count out of range');
  let previous = '';
  for (const payee of leaf.payees) {
    hex32(payee.address, 'Payee address');
    if (!LABEL.test(payee.label)) throw new Error('Invalid payee label');
    if (payee.address === owner) throw new Error('Owner account cannot be a payee');
    if (payee.address === leaf.wallet) throw new Error('Agent wallet cannot be its own payee');
    if (payee.address <= previous) throw new Error('Payees must be sorted by address and unique');
    previous = payee.address;
  }
}

export function encodeLeaf(leaf: AgentLeaf, owner: string): Buffer {
  validateLeaf(leaf, owner);
  const parts: Buffer[] = [
    Buffer.from([3, leaf.agentId.length]), Buffer.from(leaf.agentId, 'ascii'),
    Buffer.from(leaf.wallet, 'hex'), u64(leaf.badge),
    u64(leaf.dailyCap), u64(leaf.perPaymentCap), u64(leaf.walletCap),
    u64(leaf.autoCap), u64(leaf.supervisedCap), Buffer.from([leaf.payees.length]),
  ];
  for (const payee of leaf.payees) {
    parts.push(Buffer.from(payee.address, 'hex'), Buffer.from([payee.label.length]), Buffer.from(payee.label, 'ascii'));
  }
  return Buffer.concat(parts);
}

export function decodeLeaf(bytes: Buffer, owner: string): AgentLeaf {
  let at = 0;
  const take = (n: number): Buffer => {
    if (at + n > bytes.length) throw new Error('Truncated leaf');
    const out = bytes.subarray(at, at + n);
    at += n;
    return out;
  };
  if (take(1)[0] !== 3) throw new Error('Unknown leaf version');
  const agentId = take(take(1)[0]!).toString('ascii');
  const wallet = take(32).toString('hex');
  const badge = take(8).readBigUInt64BE();
  const dailyCap = take(8).readBigUInt64BE();
  const perPaymentCap = take(8).readBigUInt64BE();
  const walletCap = take(8).readBigUInt64BE();
  const autoCap = take(8).readBigUInt64BE();
  const supervisedCap = take(8).readBigUInt64BE();
  const count = take(1)[0]!;
  const payees: Payee[] = [];
  for (let i = 0; i < count; ++i) {
    const address = take(32).toString('hex');
    payees.push({ address, label: take(take(1)[0]!).toString('ascii') });
  }
  if (at !== bytes.length) throw new Error('Trailing leaf bytes');
  const leaf = { agentId, wallet, badge, dailyCap, perPaymentCap, walletCap, autoCap, supervisedCap, payees };
  validateLeaf(leaf, owner);
  return leaf;
}

export function leafHash(leafBytes: Buffer): Buffer {
  return sha256(Buffer.from([0]), Buffer.from(LEAF_DOMAIN, 'ascii'), leafBytes);
}
function node(left: Buffer, right: Buffer): Buffer {
  return sha256(Buffer.from([1]), left, right);
}

/** Leaves must be sorted by agent id; duplicates are rejected. */
export function checkLeafSet(leaves: AgentLeaf[], owner: string, totalBudget: bigint): void {
  if (leaves.length < 1 || leaves.length > MAX_LEAVES) throw new Error('Leaf count out of range');
  if (totalBudget < 1n || totalBudget > MAX_TOTAL_BUDGET) throw new Error('Total budget out of range');
  let previous = '';
  const wallets = new Set<string>();
  for (const leaf of leaves) {
    validateLeaf(leaf, owner);
    if (leaf.agentId === previous) throw new Error(`Duplicate agent ${leaf.agentId}`);
    if (leaf.agentId < previous) throw new Error('Leaves must be sorted by agent id');
    if (wallets.has(leaf.wallet)) throw new Error('Two agents share a wallet');
    wallets.add(leaf.wallet);
    if (leaf.dailyCap > totalBudget) throw new Error('Agent daily cap exceeds total budget');
    previous = leaf.agentId;
  }
}

function levels(hashes: Buffer[]): Buffer[][] {
  if (hashes.length === 0) throw new Error('Empty tree');
  const out = [hashes];
  while (out[out.length - 1]!.length > 1) {
    const level = out[out.length - 1]!;
    const next: Buffer[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? node(level[i]!, level[i + 1]!) : level[i]!);
    out.push(next);
  }
  return out;
}

export function merkleRoot(leafBytes: Buffer[]): Buffer {
  const all = levels(leafBytes.map(leafHash));
  return all[all.length - 1]![0]!;
}

/** Sibling hashes bottom-up; promoted levels contribute nothing. */
export function merkleProof(leafBytes: Buffer[], index: number): string[] {
  if (!Number.isInteger(index) || index < 0 || index >= leafBytes.length) throw new Error('Leaf index out of range');
  const proof: string[] = [];
  let i = index;
  for (const level of levels(leafBytes.map(leafHash)).slice(0, -1)) {
    const sibling = i ^ 1;
    if (sibling < level.length) proof.push(level[sibling]!.toString('hex'));
    i >>= 1;
  }
  return proof;
}

export function verifyMerkleProof(leaf: Buffer, index: number, count: number, proof: string[], root: string): boolean {
  if (!Number.isInteger(index) || !Number.isInteger(count) || index < 0 || index >= count || count > MAX_LEAVES) return false;
  let hash = leafHash(leaf);
  let i = index;
  let width = count;
  let used = 0;
  while (width > 1) {
    const sibling = i ^ 1;
    if (sibling < width) {
      const step = proof[used++];
      if (step === undefined || !HEX32.test(step)) return false;
      const other = Buffer.from(step, 'hex');
      hash = i & 1 ? node(other, hash) : node(hash, other);
    }
    i >>= 1;
    width = Math.ceil(width / 2);
  }
  return used === proof.length && hash.toString('hex') === root;
}

export function validateEnvelope(e: Envelope): void {
  for (const [value, what] of [[e.genesis, 'genesis'], [e.owner, 'owner'], [e.deviceKey, 'device key'], [e.root, 'root']] as const) {
    hex32(value, what);
  }
  if (e.epoch < 1n || e.epoch > U64_MAX) throw new Error('Epoch out of range');
  // Payment transactions carry a u32-range expiry; the device bounds them by expiresAt.
  if (e.issuedAt < 1n || e.expiresAt <= e.issuedAt || e.expiresAt > 0xffffffffn) throw new Error('Invalid validity window');
  if (e.expiresAt - e.issuedAt > BigInt(MAX_LIFETIME_SECONDS)) throw new Error('Bundle lifetime exceeds one day');
  if (e.totalBudget < 1n || e.totalBudget > MAX_TOTAL_BUDGET) throw new Error('Total budget out of range');
  if (!Number.isInteger(e.leafCount) || e.leafCount < 1 || e.leafCount > MAX_LEAVES) throw new Error('Leaf count out of range');
}

export function encodeEnvelope(e: Envelope): Buffer {
  validateEnvelope(e);
  return Buffer.concat([
    Buffer.from(BUNDLE_DOMAIN, 'ascii'), Buffer.from(e.genesis, 'hex'), Buffer.from(e.owner, 'hex'),
    Buffer.from(e.deviceKey, 'hex'), u64(e.epoch), u64(e.issuedAt), u64(e.expiresAt), u64(e.totalBudget),
    Buffer.from([e.leafCount]), Buffer.from(e.root, 'hex'),
  ]);
}

export const ENVELOPE_SIZE = BUNDLE_DOMAIN.length + 32 * 3 + 8 * 4 + 1 + 32;

export function decodeEnvelope(bytes: Buffer): Envelope {
  if (bytes.length !== ENVELOPE_SIZE || bytes.subarray(0, 14).toString('ascii') !== BUNDLE_DOMAIN) {
    throw new Error('Not a v3 bundle envelope');
  }
  const h = (from: number) => bytes.subarray(from, from + 32).toString('hex');
  const n = (from: number) => bytes.readBigUInt64BE(from);
  const e: Envelope = {
    genesis: h(14), owner: h(46), deviceKey: h(78),
    epoch: n(110), issuedAt: n(118), expiresAt: n(126), totalBudget: n(134),
    leafCount: bytes[142]!, root: h(143),
  };
  validateEnvelope(e);
  return e;
}

export function envelopeHash(bytes: Buffer): string {
  return sha256(bytes).toString('hex');
}

/** Concordium account message digest: what the device's Ed25519 key signs. */
export function bundleSignDigest(owner: string, envelope: Buffer): Buffer {
  return sha256(hex32(owner, 'owner'), Buffer.alloc(8), envelope);
}

export interface Bundle { envelope: Envelope; leaves: AgentLeaf[]; leafBytes: Buffer[] }

/** Build the envelope and leaves for an unsigned bundle. */
export function buildBundle(input: Omit<Envelope, 'leafCount' | 'root'>, leaves: AgentLeaf[]): Bundle {
  checkLeafSet(leaves, input.owner, input.totalBudget);
  const leafBytes = leaves.map((leaf) => encodeLeaf(leaf, input.owner));
  const envelope: Envelope = { ...input, leafCount: leaves.length, root: merkleRoot(leafBytes).toString('hex') };
  validateEnvelope(envelope);
  return { envelope, leaves, leafBytes };
}

/** Commitment data published on chain (RegisterData): "BOOP1" | epoch | envelope hash. */
export function commitmentData(envelope: Buffer): Buffer {
  return Buffer.concat([Buffer.from('BOOP1', 'ascii'), u64(decodeEnvelope(envelope).epoch), Buffer.from(envelopeHash(envelope), 'hex')]);
}
