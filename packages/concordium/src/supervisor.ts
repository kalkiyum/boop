import { createHash } from 'node:crypto';
import { AccountAddress, buildBasicAccountSigner, signMessage, verifyMessageSignature, type AccountInfo, type AccountTransactionSignature } from '@concordium/web-sdk';
import { AccountTransactionV1, Transaction } from '@concordium/web-sdk/transactions';
import type { PaymentPayload, PaymentRequirements } from '@x402/core/types';
import { accountHex, type BundleFile } from './bundle-file.js';
import type { TransferOutcome } from './chain.js';
import type { Store } from './json-store.js';
import { buildRequestTransfer, requestMemo, toJsonSafe } from './x402-payment.js';

// Carries an agent's request for an owner payment to the device and back. It
// holds no key and decides nothing the device does not check again: it stores
// each request before the device sees it, never re-sends it as a new payment,
// and lets only the chain say what settled.

export interface OwnerRequest {
  agentId: string;
  epoch: string;
  requirements: PaymentRequirements;
  resource: NonNullable<PaymentPayload['resource']>;
  signature: AccountTransactionSignature; // by the agent's wallet
}

/** Signed before anything reaches the chain: prepared, signed, submitted.
 * Ended without a signature: refused (host or device limits), vetoed, declined, expired, aborted.
 * After a signature: confirmed, unknown (nonce used, not proven to be this payment; stays counted), dropped (expired unused, can never execute). */
export type RequestStatus =
  | 'prepared' | 'signed' | 'submitted'
  | 'refused' | 'vetoed' | 'declined' | 'expired' | 'aborted'
  | 'confirmed' | 'unknown' | 'dropped';

export interface SupervisedRecord {
  id: string; // memo hex, also the device request id
  requestId: string; // as issued by the seller
  agentId: string;
  epoch: string;
  amount: string;
  payTo: string;
  status: RequestStatus;
  /** Not in the agent's list: the device shows the full address and needs a hold. */
  newPayee?: boolean;
  reason?: string;
  approval?: 'countdown' | 'hold';
  nonce?: string;
  expiry?: number;
  digest?: string;
  command?: string;
  payment?: PaymentPayload;
  transaction?: string;
  createdAt: number;
  updatedAt: number;
}
export interface SupervisorState { records: SupervisedRecord[] }

export type DeviceResult =
  | { state: 'approved'; signature: string }
  | { state: 'vetoed' | 'declined' | 'expired' | 'aborted' }
  | { state: 'refused'; reason: string }
  | { state: 'lost' }; // connection ended before a result

export interface SupervisorDevice {
  connected(): boolean;
  pay(command: string, expected: { digest: string; recipient: string; sponsor: string }, onApproval: (kind: 'countdown' | 'hold') => void): Promise<DeviceResult>;
  report(digest: string, result: 'paid' | 'failed', transaction?: string): Promise<void>;
}

export interface SupervisorDeps {
  owner: string; // Base58
  deviceKeyIndex: number;
  bundle: () => BundleFile;
  network: string;
  store: Store<SupervisorState>;
  now: () => number;
  device: SupervisorDevice;
  chain: {
    account(hex: string): Promise<Pick<AccountInfo, 'accountThreshold' | 'accountCredentials' | 'accountAddress'>>;
    ownerNonce(): Promise<{ next: bigint; allFinal: boolean; finalized: bigint }>;
    finalizedTime(): Promise<number>;
    outcome(hash: string): Promise<TransferOutcome>;
  };
  verifySignature(digest: string, signature: string): boolean;
  /** Called after every stored change. */
  audit?: { append(record: SupervisedRecord): void };
  onEvent?: (record: SupervisedRecord) => void;
}

const TTL = 170;
const OPEN: RequestStatus[] = ['prepared', 'signed', 'submitted'];
export const isOpen = (status: RequestStatus): boolean => OPEN.includes(status);

/** What the agent's wallet signs: this agent wants this exact offer paid under this epoch. */
export function requestMessage(r: Pick<OwnerRequest, 'agentId' | 'epoch' | 'requirements'>): string {
  const hash = createHash('sha256').update(JSON.stringify(r.requirements)).digest('hex');
  return `boop:owner-request:v1|${r.epoch}|${r.agentId}|${hash}`;
}
export async function signOwnerRequest(wallet: string, signKey: string, r: Omit<OwnerRequest, 'signature'>): Promise<OwnerRequest> {
  return { ...r, signature: await signMessage(AccountAddress.fromBase58(wallet), requestMessage(r), buildBasicAccountSigner(signKey)) };
}

export class SupervisorRefused extends Error {
  constructor(readonly reason: string) { super(reason); }
}

export function createSupervisor(deps: SupervisorDeps) {
  const running = new Map<string, Promise<SupervisedRecord>>();

  const find = (id: string) => deps.store.read().records.find((r) => r.id === id);
  function save(record: SupervisedRecord): SupervisedRecord {
    record.updatedAt = deps.now();
    const state = deps.store.read();
    const index = state.records.findIndex((r) => r.id === record.id);
    if (index < 0) state.records.push(record); else state.records[index] = record;
    deps.store.write(state);
    deps.audit?.append(record);
    deps.onEvent?.(record);
    return find(record.id)!;
  }

  /** Ask the device (again). The same command always yields the same stored answer. */
  async function deliver(record: SupervisedRecord): Promise<SupervisedRecord> {
    const payment = record.payment!;
    const result = await deps.device.pay(record.command!, {
      digest: record.digest!, recipient: record.payTo, sponsor: String(payment.accepted.extra.feePayer),
    }, (approval) => { save({ ...record, approval }); record = find(record.id)!; });
    if (result.state === 'lost') return record; // Still prepared; asked again on reconnect.
    if (result.state === 'refused') return save({ ...record, status: 'refused', reason: result.reason });
    if (result.state !== 'approved') return save({ ...record, status: result.state });
    if (!deps.verifySignature(record.digest!, result.signature)) return save({ ...record, status: 'aborted', reason: 'bad_device_signature' });
    const signable = Transaction.signableFromJSON((payment.payload as { signedTransaction: never }).signedTransaction);
    const signed = Transaction.addSignature(signable as never, { 0: { [deps.deviceKeyIndex]: result.signature } });
    return save({
      ...record, status: 'signed',
      payment: { ...payment, payload: { signedTransaction: toJsonSafe(Transaction.toJSON(signed)) as Record<string, unknown> } },
    });
  }

  /** Move one record forward, from chain facts only. `claimed` is a hash someone named for it. */
  async function reconcileOne(record: SupervisedRecord, claimed = record.transaction): Promise<SupervisedRecord> {
    // Another step may finish while the chain is being asked; it wins.
    const advance = (change: Partial<SupervisedRecord>): SupervisedRecord => {
      const current = find(record.id)!;
      return current.status === record.status && current.transaction === record.transaction ? save({ ...current, ...change }) : current;
    };
    // Time before nonce and outcome: past the expiry, "absent" is final.
    const time = await deps.chain.finalizedTime();
    if (claimed) {
      const outcome = await deps.chain.outcome(claimed);
      if (outcome.state === 'pending') return claimed === record.transaction ? record : advance({ status: 'submitted', transaction: claimed });
      // Any other payment under that hash proves nothing about this one.
      if (outcome.state === 'finalized' && outcome.sender === deps.owner && outcome.recipient === record.payTo &&
          outcome.amount === record.amount && outcome.memo === record.id) return advance({ status: 'confirmed', transaction: claimed });
    }
    const { finalized } = await deps.chain.ownerNonce();
    // Used by some transaction; without its hash this host cannot tell which. Stays counted.
    if (finalized > BigInt(record.nonce!)) return record.status === 'unknown' ? record : advance({ status: 'unknown', reason: 'nonce_used' });
    if (time > record.expiry!) return advance({ status: 'dropped', reason: 'expired_unused' });
    return record;
  }

  async function verifyRequest(r: OwnerRequest): Promise<{ newPayee: boolean }> {
    const bundle = deps.bundle();
    const leaf = bundle.agents.find((a) => a.agentId === r.agentId);
    if (!leaf) throw new SupervisorRefused('agent_not_allowed');
    // A wallet that does not exist on chain cannot have signed anything.
    const account = await deps.chain.account(leaf.wallet).catch(() => { throw new SupervisorRefused('bad_agent_signature'); });
    if (accountHex(AccountAddress.toBase58(account.accountAddress)) !== leaf.wallet ||
        !(await verifyMessageSignature(requestMessage(r), r.signature, account).catch(() => false))) throw new SupervisorRefused('bad_agent_signature');
    if (r.epoch !== bundle.epoch) throw new SupervisorRefused('epoch_mismatch');
    const q = r.requirements;
    if (q.scheme !== 'exact' || q.network !== deps.network || q.asset !== 'CCD' || !/^[1-9][0-9]{0,18}$/.test(q.amount) ||
        typeof q.extra?.feePayer !== 'string' || typeof q.extra.requestId !== 'string') throw new SupervisorRefused('unsupported_requirement');
    let payTo: string;
    try { payTo = accountHex(q.payTo); accountHex(q.extra.feePayer); } catch { throw new SupervisorRefused('unsupported_requirement'); }
    const newPayee = !leaf.payees.some((p) => p.address === payTo);
    // Unlisted is allowed (the device asks for a hold), but never the owner or any agent's wallet:
    // owner money into an agent wallet would bypass its top-up limit.
    if (newPayee && (payTo === accountHex(deps.owner) || bundle.agents.some((a) => a.wallet === payTo))) throw new SupervisorRefused('payee_not_allowed');
    if (BigInt(q.amount) > BigInt(leaf.perPaymentCap)) throw new SupervisorRefused('amount_over_cap');
    if (BigInt(deps.now() + TTL) > BigInt(bundle.expiresAt)) throw new SupervisorRefused('expired');
    return { newPayee };
  }

  async function start(r: OwnerRequest, id: string, newPayee: boolean): Promise<SupervisedRecord> {
    const base: SupervisedRecord = {
      id, requestId: String(r.requirements.extra.requestId), agentId: r.agentId, epoch: r.epoch, amount: r.requirements.amount,
      payTo: r.requirements.payTo, status: 'prepared', ...(newPayee ? { newPayee } : {}), createdAt: deps.now(), updatedAt: deps.now(),
    };
    const refuse = (reason: string) => save({ ...base, status: 'refused', reason });
    // Nothing above the unattended cap is queued or signed elsewhere while the device is away.
    if (!deps.device.connected()) return refuse('device_offline');
    for (const open of deps.store.read().records.filter((o) => isOpen(o.status))) {
      if (isOpen((await reconcileOne(open)).status)) return refuse('earlier_payment_unresolved');
    }
    const { next, allFinal } = await deps.chain.ownerNonce();
    if (!allFinal) return refuse('owner_account_busy');
    const expiry = deps.now() + TTL;
    const signable = buildRequestTransfer({ requirements: r.requirements, sender: deps.owner, nonce: next, expiry, requestId: base.requestId });
    const digest = Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(signable))).toString('hex');
    const command = ['pay', id, r.epoch, r.agentId, accountHex(deps.owner), accountHex(String(r.requirements.extra.feePayer)), accountHex(r.requirements.payTo),
      r.requirements.amount, next, expiry].join(' ');
    const record = save({ // Before the device can sign it.
      ...base, nonce: next.toString(), expiry, digest, command,
      payment: { x402Version: 2, resource: r.resource, accepted: r.requirements, payload: { signedTransaction: toJsonSafe(Transaction.toJSON(signable)) as Record<string, unknown> } },
    });
    return deliver(record);
  }

  return {
    /** One owner payment. Repeating a request returns its first result. */
    async request(r: OwnerRequest): Promise<SupervisedRecord> {
      const { newPayee } = await verifyRequest(r);
      const id = requestMemo(String(r.requirements.extra.requestId)).toString('hex');
      const known = find(id);
      if (known) {
        if (known.agentId !== r.agentId || known.epoch !== r.epoch || known.amount !== r.requirements.amount || known.payTo !== r.requirements.payTo) {
          throw new SupervisorRefused('request_conflict');
        }
        const active = running.get(id);
        if (active) return active;
        if (known.status !== 'prepared') return known;
        if (running.size) throw new SupervisorRefused('busy');
        if (!deps.device.connected()) throw new SupervisorRefused('device_offline');
      } else if (running.size) throw new SupervisorRefused('busy'); // Not recorded; the agent may ask again.
      const run = (known ? deliver(known) : start(r, id, newPayee)).finally(() => running.delete(id));
      running.set(id, run);
      return run;
    },
    /** A hash named by anyone; only the chain decides whether it is this payment. */
    async settlement(id: string, transaction: string): Promise<SupervisedRecord> {
      const record = find(id);
      if (!record?.digest || !/^[0-9a-f]{64}$/.test(transaction)) throw new SupervisorRefused('unknown_request');
      if (!['signed', 'submitted', 'unknown'].includes(record.status)) return record;
      const seen = await deps.chain.outcome(transaction);
      if (seen.state === 'absent' || seen.state === 'failed') throw new SupervisorRefused('not_on_chain');
      const done = await reconcileOne(record, transaction);
      if (done.status === 'confirmed') await deps.device.report(done.digest!, 'paid', transaction).catch(() => undefined);
      return done;
    },
    /** After a restart or reconnect: re-ask the device, then let the chain decide. */
    async recover(): Promise<void> {
      for (const record of deps.store.read().records.filter((o) => isOpen(o.status))) {
        if (running.has(record.id)) continue;
        let current = record;
        if (current.status === 'prepared' && deps.device.connected() && running.size === 0 && deps.now() < current.expiry!) {
          const run = deliver(current).finally(() => running.delete(record.id));
          running.set(record.id, run);
          current = await run;
        }
        if (isOpen(current.status)) await reconcileOne(current);
      }
    },
    records: () => deps.store.read().records,
    busy: () => running.size > 0,
  };
}
export type Supervisor = ReturnType<typeof createSupervisor>;
