import { createHash } from 'node:crypto';
import {
  AccountAddress, AccountTransactionType, CcdAmount, ContractAddress, Energy, isKnown, Parameter, ReceiveName, SequenceNumber, TransactionEventTag,
  TransactionExpiry, TransactionHash, type ContractTraceEvent,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { Transaction } from '@concordium/web-sdk/transactions';
import type { TransferOutcome } from './chain.js';

// Laptop side of contracts/vault: parameters in the contract's own byte layout
// (concordium-std Serial: little-endian integers, u32-prefixed vectors), the
// view, its events and its rejection codes.

export const VAULT_CONTRACT = 'boop_vault';
export const ACTION = { pause: 1, resume: 2, recall: 3 } as const;
export type AdminAction = keyof typeof ACTION;
/** Contract rejections in enum order: code -1 is the first. */
export const VAULT_ERRORS = [
  'parse_params', 'log_full', 'log_malformed', 'paused', 'no_permission', 'expired', 'not_yet_valid', 'bad_proof', 'bad_leaf',
  'not_agent', 'payee_not_allowed', 'amount_over_cap', 'over_agent_budget', 'over_total_budget', 'insufficient_funds', 'bad_envelope',
  'wrong_genesis', 'wrong_owner', 'wrong_device', 'bad_signature', 'stale_epoch', 'stale_nonce', 'message_expired', 'bad_action',
  'transfer_failed',
] as const;
export function vaultError(code: number): string {
  return VAULT_ERRORS[-code - 1] ?? `reject_${code}`;
}
/** Enough for pay with a four-leaf proof and three payees (about 6 000 used on a local chain). */
export const PAY_ENERGY = 20_000n;

export interface VaultAddress { index: bigint; subindex: bigint }
export function vaultAddress(v: { index: string | number | bigint; subindex?: string | number | bigint }): ContractAddress.Type {
  return ContractAddress.create(BigInt(v.index), BigInt(v.subindex ?? 0));
}

const u8 = (n: number) => Buffer.from([n]);
function u64le(n: bigint): Buffer { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; }
function u64be(n: bigint): Buffer { const b = Buffer.alloc(8); b.writeBigUInt64BE(n); return b; }
function u32le(n: number): Buffer { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }
function fixed(hex: string, size: number, what: string): Buffer {
  const b = Buffer.from(hex, 'hex');
  if (b.length !== size || b.toString('hex') !== hex.toLowerCase()) throw new Error(`${what} must be ${size} bytes of hex`);
  return b;
}
const account = (base58: string) => Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(base58)));

export function encodeInit(p: { owner: string; deviceKey: string; credential: number; keyIndex: number; genesis: string }): Buffer {
  return Buffer.concat([account(p.owner), fixed(p.deviceKey, 32, 'device key'), u8(p.credential), u8(p.keyIndex), fixed(p.genesis, 32, 'genesis')]);
}
export function encodeActivate(envelopeHex: string, signatureHex: string): Buffer {
  const envelope = fixed(envelopeHex, 175, 'envelope');
  return Buffer.concat([u32le(envelope.length), envelope, fixed(signatureHex, 64, 'signature')]);
}
export interface PayParams { leaf: string; index: number; proof: string[]; payee: string; amount: bigint; request: string }
export function encodePay(p: PayParams): Buffer {
  const leaf = Buffer.from(p.leaf, 'hex');
  return Buffer.concat([
    u32le(leaf.length), leaf, u8(p.index), u32le(p.proof.length), ...p.proof.map((h) => fixed(h, 32, 'proof step')),
    account(p.payee), u64le(p.amount), fixed(p.request, 32, 'request'),
  ]);
}
export function decodePay(bytes: Uint8Array): PayParams | undefined {
  const b = Buffer.from(bytes);
  try {
    let at = 0;
    const take = (n: number) => { if (at + n > b.length) throw new Error('short'); const out = b.subarray(at, at + n); at += n; return out; };
    const leaf = take(take(4).readUInt32LE()).toString('hex');
    const index = take(1)[0]!;
    const steps = take(4).readUInt32LE();
    if (steps > 8) return undefined;
    const proof = Array.from({ length: steps }, () => take(32).toString('hex'));
    const payee = AccountAddress.toBase58(AccountAddress.fromBuffer(Uint8Array.from(take(32)).buffer));
    const amount = take(8).readBigUInt64LE();
    const request = take(32).toString('hex');
    return at === b.length ? { leaf, index, proof, payee, amount, request } : undefined;
  } catch { return undefined; }
}
export function encodeAdmin(p: { action: number; nonce: bigint; expiry: bigint; signature: string }): Buffer {
  return Buffer.concat([u8(p.action), u64le(p.nonce), u64le(p.expiry), fixed(p.signature, 64, 'signature')]);
}

/** What the board signs for pause/resume/recall (big-endian, as in the contract). */
export function adminMessage(vault: ContractAddress.Type, action: number, nonce: bigint, expiry: bigint): Buffer {
  return Buffer.concat([Buffer.from('boop:vault:v1', 'ascii'), u64be(vault.index), u64be(vault.subindex), u8(action), u64be(nonce), u64be(expiry)]);
}
/** Concordium account-message digest: SHA256(owner | 8 zero bytes | message). */
export function accountMessageDigest(owner: string, message: Buffer): Buffer {
  return createHash('sha256').update(account(owner)).update(Buffer.alloc(8)).update(message).digest();
}

export interface VaultView {
  owner: string; deviceKey: string; paused: boolean; adminNonce: bigint; balance: bigint;
  permission?: { epoch: bigint; issuedAt: bigint; expiresAt: bigint; totalBudget: bigint; leafCount: number; root: string };
  total: { epoch: bigint; amount: bigint };
  agents: { agent: string; epoch: bigint; amount: bigint }[];
}
export function decodeView(bytes: Uint8Array): VaultView {
  const b = Buffer.from(bytes);
  let at = 0;
  const take = (n: number) => { if (at + n > b.length) throw new Error('Vault view is short'); const out = b.subarray(at, at + n); at += n; return out; };
  const u64 = () => take(8).readBigUInt64LE();
  const owner = AccountAddress.toBase58(AccountAddress.fromBuffer(Uint8Array.from(take(32)).buffer));
  const deviceKey = take(32).toString('hex');
  const paused = take(1)[0] === 1;
  const adminNonce = u64();
  const balance = u64();
  const permission = take(1)[0] === 1
    ? { epoch: u64(), issuedAt: u64(), expiresAt: u64(), totalBudget: u64(), leafCount: take(1)[0]!, root: take(32).toString('hex') }
    : undefined;
  const total = { epoch: u64(), amount: u64() };
  const agents = Array.from({ length: take(4).readUInt32LE() }, () => ({ agent: take(take(4).readUInt32LE()).toString('utf8'), epoch: u64(), amount: u64() }));
  if (at !== b.length) throw new Error('Vault view has trailing bytes');
  return { owner, deviceKey, paused, adminNonce, balance, ...(permission ? { permission } : {}), total, agents };
}

export type VaultEvent =
  | { type: 'deposited'; amount: bigint }
  | { type: 'activated'; epoch: bigint; expiresAt: bigint }
  | { type: 'paid'; epoch: bigint; agent: string; payee: string; amount: bigint; request: string }
  | { type: 'paused' | 'resumed'; nonce: bigint }
  | { type: 'recalled'; nonce: bigint; amount: bigint };
export function decodeEvent(bytes: Uint8Array): VaultEvent | undefined {
  const b = Buffer.from(bytes);
  try {
    let at = 1;
    const take = (n: number) => { if (at + n > b.length) throw new Error('short'); const out = b.subarray(at, at + n); at += n; return out; };
    const u64 = () => take(8).readBigUInt64LE();
    switch (b[0]) {
      case 0: { const tag = take(1)[0]; take(tag === 0 ? 32 : 16); return { type: 'deposited', amount: u64() }; }
      case 1: return { type: 'activated', epoch: u64(), expiresAt: u64() };
      case 2: {
        const epoch = u64();
        const agent = take(take(4).readUInt32LE()).toString('utf8');
        const payee = AccountAddress.toBase58(AccountAddress.fromBuffer(Uint8Array.from(take(32)).buffer));
        return { type: 'paid', epoch, agent, payee, amount: u64(), request: take(32).toString('hex') };
      }
      case 3: return { type: 'paused', nonce: u64() };
      case 4: return { type: 'resumed', nonce: u64() };
      case 5: return { type: 'recalled', nonce: u64(), amount: u64() };
      default: return undefined;
    }
  } catch { return undefined; }
}

/** Events the vault logged in one transaction, in order. */
export function vaultEvents(events: readonly unknown[], vault: ContractAddress.Type): VaultEvent[] {
  const out: VaultEvent[] = [];
  for (const event of events as ContractTraceEvent[]) {
    if (!isKnown(event) || !('events' in event) || !('address' in event) || !ContractAddress.equals(event.address, vault)) continue;
    for (const raw of event.events) {
      const decoded = decodeEvent(new Uint8Array(raw.buffer));
      if (decoded) out.push(decoded);
    }
  }
  return out;
}

/**
 * A finalized vault payment in the same shape as a transfer: sender is the
 * agent wallet that signed it, recipient and amount are the CCD the vault
 * actually moved, memo is the request it named.
 */
export function vaultPaymentOutcome(summary: unknown, vault: ContractAddress.Type): TransferOutcome {
  const s = summary as { type?: string; transactionType?: string; sender?: AccountAddress.Type; events?: unknown[] } | undefined;
  if (s?.type !== 'accountTransaction' || s.transactionType !== 'update' || !s.sender || !s.events) return { state: 'failed' };
  const paid = vaultEvents(s.events, vault).filter((e) => e.type === 'paid');
  const transfers = (s.events as ContractTraceEvent[]).filter((e) => isKnown(e) && e.tag === TransactionEventTag.Transferred);
  if (paid.length !== 1 || transfers.length !== 1) return { state: 'failed' };
  const p = paid[0] as Extract<VaultEvent, { type: 'paid' }>;
  const t = transfers[0] as Extract<ContractTraceEvent, { tag: TransactionEventTag.Transferred }>;
  if (!ContractAddress.equals(t.from, vault) || AccountAddress.toBase58(t.to) !== p.payee || t.amount.microCcdAmount !== p.amount) return { state: 'failed' };
  return { state: 'finalized', sender: AccountAddress.toBase58(s.sender), recipient: p.payee, amount: p.amount.toString(), memo: p.request };
}

export async function readVault(client: Pick<ConcordiumGRPCNodeClient, 'invokeContract' | 'getConsensusStatus'>, vault: ContractAddress.Type): Promise<VaultView> {
  const block = (await client.getConsensusStatus()).lastFinalizedBlock;
  const result = await client.invokeContract({ contract: vault, method: ReceiveName.fromString(`${VAULT_CONTRACT}.view`) }, block);
  if (result.tag !== 'success' || !result.returnValue) throw new Error('Vault view failed');
  return decodeView(Parameter.toBuffer(result.returnValue as never));
}

/** Run an entrypoint without a transaction: the contract's own verdict, or ok with the energy used. */
export async function simulate(
  client: Pick<ConcordiumGRPCNodeClient, 'invokeContract' | 'getConsensusStatus'>, vault: ContractAddress.Type,
  invoker: string, entrypoint: string, parameter: Buffer, amount = 0n,
): Promise<{ ok: true; energy: bigint } | { ok: false; reason: string }> {
  const block = (await client.getConsensusStatus()).lastFinalizedBlock;
  const result = await client.invokeContract({
    contract: vault, invoker: AccountAddress.fromBase58(invoker), method: ReceiveName.fromString(`${VAULT_CONTRACT}.${entrypoint}`),
    parameter: Parameter.fromBuffer(Uint8Array.from(parameter).buffer), amount: CcdAmount.fromMicroCcd(amount), energy: Energy.create(500_000n),
  }, block);
  if (result.tag === 'success') return { ok: true, energy: result.usedEnergy.value };
  const reason = result.reason as { tag?: string; rejectReason?: number };
  return { ok: false, reason: reason.tag === 'RejectedReceive' && typeof reason.rejectReason === 'number' ? vaultError(reason.rejectReason) : String(reason.tag ?? 'failed') };
}

/** The agent's sponsored call to vault.pay; the seller adds the fee payer's signature. */
export function buildVaultPay(p: { vault: ContractAddress.Type; sender: string; sponsor: string; nonce: bigint; expiry: number; params: PayParams; energy?: bigint }) {
  const signable = Transaction.updateContract({
    amount: CcdAmount.zero(), address: p.vault, receiveName: ReceiveName.fromString(`${VAULT_CONTRACT}.pay`),
    message: Parameter.fromBuffer(Uint8Array.from(encodePay(p.params)).buffer),
  }, Energy.create(p.energy ?? PAY_ENERGY))
    .addMetadata({ sender: AccountAddress.fromBase58(p.sender), nonce: SequenceNumber.create(p.nonce), expiry: TransactionExpiry.fromEpochSeconds(BigInt(p.expiry)) })
    .addSponsor(AccountAddress.fromBase58(p.sponsor))
    .build();
  if (signable.version !== 1) throw new Error('Expected V1 sponsored transaction');
  return signable;
}

/** Fields of a sender-signed vault payment as the seller must judge them. */
export interface VaultWire {
  header: { sender: string; nonce: number; expiry: number; sponsor?: string; energy: bigint };
  contract: ContractAddress.Type; receiveName: string; amount: bigint; params: PayParams;
}
export function vaultWire(signedJson: unknown): VaultWire | undefined {
  try {
    const signable = Transaction.signableFromJSON(signedJson as never);
    if (signable.version !== 1) return undefined;
    const tx = signable as unknown as {
      header: { sender: AccountAddress.Type; nonce: SequenceNumber.Type; expiry: TransactionExpiry.Type; sponsor?: { account: AccountAddress.Type }; executionEnergyAmount: Energy.Type };
      payload: { type: number; address?: ContractAddress.Type; receiveName?: ReceiveName.Type; amount?: CcdAmount.Type; message?: Parameter.Type };
    };
    const payload = tx.payload;
    if (payload.type !== AccountTransactionType.Update || !payload.address || !payload.receiveName || !payload.message || !payload.amount) return undefined;
    const params = decodePay(Parameter.toBuffer(payload.message));
    if (!params) return undefined;
    return {
      header: {
        sender: AccountAddress.toBase58(tx.header.sender), nonce: Number(tx.header.nonce.value), expiry: Number(tx.header.expiry.expiryEpochSeconds),
        ...(tx.header.sponsor ? { sponsor: AccountAddress.toBase58(tx.header.sponsor.account) } : {}),
        energy: tx.header.executionEnergyAmount.value,
      },
      contract: payload.address, receiveName: ReceiveName.toString(payload.receiveName), amount: payload.amount.microCcdAmount, params,
    };
  } catch { return undefined; }
}

export const hashHex = (hash: TransactionHash.Type) => TransactionHash.toHexString(hash);
