import { buildBasicAccountSigner, type AccountInfo, type ContractAddress } from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from '@x402/core/types';
import type { Envelope, AgentLeaf } from '../../protocol/src/bundle.js';
import { commitmentData } from '../../protocol/src/bundle.js';
import { accountHex, presentFor, type BundleFile } from './bundle-file.js';
import { checkPaymentScope, PermissionRejected, verifyPresentedPermission } from './bundle-verify.js';
import type { TransferOutcome } from './chain.js';
import type { Store } from './json-store.js';
import { signOwnerRequest, SupervisorRefused, type OwnerRequest, type SupervisedRecord } from './supervisor.js';
import { buildVaultPay, PAY_ENERGY, type PayParams } from './vault.js';
import { buildRequestTransfer, requestMemo, toJsonSafe } from './x402-payment.js';

// The agent's own wallet client. It holds only the agent wallet's key, refuses
// payments outside its device-signed leaf before signing, and never signs a
// second payment while an earlier one could still settle. A price above its
// unattended cap is passed to the supervisor for an owner payment on the device.
// With a vault, the unattended payment is the agent's call to vault.pay: the
// money is the owner's, held by the contract, and the board can pause it.

export interface PurchaseRecord {
  url: string;
  epoch: string;
  requestId: string;
  amount: string;
  payTo: string;
  nonce: string;
  expiry: number;
  payment: PaymentPayload;
  /** Set when the owner account pays through the device; `payment` is unsigned until then. */
  ownerRequest?: OwnerRequest;
  /** `requested`: waiting for the device. `open` reserves the amount until the chain settles or provably drops it. */
  status: 'requested' | 'open' | 'settled' | 'dropped';
  transaction?: string;
  lastError?: string;
}
export interface PurchaseState { records: PurchaseRecord[] }

export class PurchaseRefused extends Error {
  constructor(readonly reason: string, readonly by: 'agent' | 'seller' | 'owner' | 'vault', readonly detail?: unknown) { super(`${by}: ${reason}`); }
}

export interface AgentDeps {
  agentId: string;
  wallet: string; // Base58
  signKey: string;
  bundle: BundleFile;
  network: string;
  store: Store<PurchaseState>;
  now: () => number;
  fetch: typeof fetch;
  /** Absent: every price above the unattended cap is refused. */
  supervisor?: {
    request(r: OwnerRequest): Promise<SupervisedRecord>;
    settlement(id: string, transaction: string): Promise<unknown>;
  };
  owner?: string; // Base58
  /** Present: unattended payments come from this vault, not from the agent's own balance. */
  vault?: {
    address: ContractAddress.Type;
    balance(): Promise<bigint>;
    /** The vault's verdict on this call right now, without a transaction. */
    simulate(sender: string, params: PayParams): Promise<{ ok: true; energy: bigint } | { ok: false; reason: string }>;
  };
  chain: {
    ownerAccount(): Promise<Pick<AccountInfo, 'accountThreshold' | 'accountCredentials' | 'accountAddress'>>;
    commitment(hash: string, data: Buffer): Promise<boolean>;
    wallet(): Promise<{ balance: bigint; nonce: bigint }>;
    outcome(hash: string): Promise<TransferOutcome>;
    finalizedTime(): Promise<number>;
    /** Finalized nonce of the paying account: above a record's nonce, that nonce is spent. */
    finalizedNonce(payer: 'wallet' | 'owner'): Promise<bigint>;
  };
}

const PAYMENT_TTL = 120;
const OWNER_TTL = 170; // Leaves time for the device approval.

export function spentInEpoch(state: PurchaseState, epoch: string): bigint {
  return state.records.filter((r) => r.epoch === epoch && r.status !== 'dropped').reduce((n, r) => n + BigInt(r.amount), 0n);
}

/** Pure permission check, run before any signature exists. */
export function preflight(p: {
  requirements: PaymentRequirements; envelope: Envelope; leaf: AgentLeaf; wallet: string; network: string;
  now: number; spent: bigint; balance: bigint; supervised?: boolean;
}): 'ok' | 'ask_owner' | (string & {}) {
  const { requirements: r, leaf, envelope } = p;
  if (r.scheme !== 'exact' || r.network !== p.network || r.asset !== 'CCD') return 'unsupported_requirement';
  if (!/^[1-9][0-9]{0,18}$/.test(r.amount) || typeof r.extra?.feePayer !== 'string' || typeof r.extra.requestId !== 'string') return 'unsupported_requirement';
  if (leaf.wallet !== p.wallet) return 'wallet_not_in_leaf';
  let recipient: string, sponsor: string;
  try { recipient = accountHex(r.payTo); sponsor = accountHex(r.extra.feePayer); } catch { return 'unsupported_requirement'; }
  if (sponsor === p.wallet) return 'unsponsored_payment';
  const amount = BigInt(r.amount);
  if (BigInt(p.now) >= envelope.expiresAt) return 'expired';
  // A payee outside the leaf is never paid alone: the owner decides on the device.
  const newPayee = p.supervised === true && !leaf.payees.some((payee) => payee.address === recipient);
  const askOwner = p.supervised === true && (amount > leaf.autoCap || newPayee);
  const scope = checkPaymentScope(envelope, leaf, {
    sender: askOwner ? envelope.owner : p.wallet, recipient, amount, expiry: BigInt(p.now + (askOwner ? OWNER_TTL : PAYMENT_TTL)),
  }, { newPayee });
  if (scope !== 'ok') return scope;
  if (p.spent + amount > leaf.dailyCap) return 'daily_cap';
  if (askOwner) return 'ask_owner';
  if (p.balance < amount) return 'insufficient_balance';
  return 'ok';
}

export function createAgent(deps: AgentDeps) {
  const permission = presentFor(deps.bundle, deps.agentId);
  const walletHex = accountHex(deps.wallet);

  async function verified(): Promise<{ envelope: Envelope; leaf: AgentLeaf }> {
    let checked;
    try {
      checked = await verifyPresentedPermission(permission, {
        now: BigInt(deps.now()), latestEpoch: BigInt(deps.bundle.epoch), ownerAccount: await deps.chain.ownerAccount(),
      });
    } catch (error) {
      if (error instanceof PermissionRejected) throw new PurchaseRefused(error.reason, 'agent');
      throw error;
    }
    if (!(await deps.chain.commitment(permission.commitment, commitmentData(Buffer.from(permission.envelope, 'hex'))))) {
      throw new PurchaseRefused('commitment_missing', 'agent');
    }
    return checked;
  }

  function update(record: PurchaseRecord): void {
    const state = deps.store.read();
    const index = state.records.findIndex((r) => r.requestId === record.requestId);
    if (index < 0) state.records.push(record); else state.records[index] = record;
    deps.store.write(state);
  }

  /** Drop an open payment only when the chain proves it can no longer happen. */
  async function reconcile(record: PurchaseRecord): Promise<'dropped' | 'used' | 'may_settle'> {
    const time = await deps.chain.finalizedTime();
    const nonce = await deps.chain.finalizedNonce(record.ownerRequest ? 'owner' : 'wallet');
    if (nonce > BigInt(record.nonce)) {
      // Spent by this wallet, so it stays counted: a hash named by the seller is
      // no proof that this payment failed. The seller may still owe the delivery.
      return 'used';
    }
    if (time > record.expiry) { update({ ...record, status: 'dropped' }); return 'dropped'; }
    return 'may_settle';
  }

  async function pay(record: PurchaseRecord): Promise<{ body: unknown; transaction: string }> {
    let response: Response;
    try {
      response = await deps.fetch(record.url, {
        redirect: 'error', signal: AbortSignal.timeout(150_000), headers: {
          'PAYMENT-SIGNATURE': encodePaymentSignatureHeader(record.payment),
          'BOOP-PERMISSION': Buffer.from(JSON.stringify(permission)).toString('base64'),
        },
      });
    } catch (error) {
      update({ ...record, lastError: 'no_response' });
      throw new PurchaseRefused('no_response', 'seller', error instanceof Error ? error.message : undefined);
    }
    const body = await response.json().catch(() => undefined) as { error?: string } | undefined;
    if (response.status !== 200) {
      const reason = body?.error ?? `http_${response.status}`;
      update({ ...record, lastError: reason }); // Nothing the seller names here is trusted.
      throw new PurchaseRefused(reason, 'seller', body);
    }
    const header = response.headers.get('payment-response');
    const settlement = header ? decodePaymentResponseHeader(header) : undefined;
    const transaction = settlement?.transaction;
    if (!settlement?.success || !transaction || !/^[0-9a-f]{64}$/.test(transaction)) {
      update({ ...record, lastError: 'missing_receipt' });
      throw new PurchaseRefused('missing_receipt', 'seller');
    }
    // Do not take the seller's word for settlement: the transaction must be this
    // payment (request memo), and not one already counted for another purchase.
    const reused = deps.store.read().records.some((other) => other.transaction === transaction && other.requestId !== record.requestId);
    const outcome = await deps.chain.outcome(transaction);
    if (reused || outcome.state !== 'finalized' || outcome.sender !== (record.ownerRequest ? deps.owner : deps.wallet) || outcome.recipient !== record.payTo || outcome.amount !== record.amount ||
        outcome.memo !== requestMemo(record.requestId).toString('hex')) {
      update({ ...record, lastError: 'receipt_not_on_chain' });
      throw new PurchaseRefused('receipt_not_on_chain', 'seller', outcome);
    }
    update({ ...record, status: 'settled', transaction });
    if (record.ownerRequest) {
      // For the device screen and the audit log; the purchase is already proven.
      await deps.supervisor?.settlement(requestMemo(record.requestId).toString('hex'), transaction).catch(() => undefined);
    }
    return { body, transaction };
  }

  /** Get the device's decision for a stored request; asking again never creates a second payment. */
  async function askOwner(record: PurchaseRecord): Promise<PurchaseRecord> {
    const refuse = (reason: string, final: boolean): never => {
      update({ ...record, lastError: reason, ...(final ? { status: 'dropped' as const } : {}) });
      throw new PurchaseRefused(reason, 'owner');
    };
    let answer: SupervisedRecord;
    try {
      answer = await deps.supervisor!.request(record.ownerRequest!);
    } catch (error) {
      // No answer: it may still be approved, so keep asking for this one first.
      if (!(error instanceof SupervisorRefused)) return refuse('supervisor_unreachable', false);
      return refuse(error.reason, !['busy', 'device_offline'].includes(error.reason));
    }
    if (answer.status === 'prepared') return refuse('device_result_unknown', false);
    if (!answer.payment || !['signed', 'submitted', 'confirmed', 'unknown'].includes(answer.status)) {
      return refuse(answer.reason ? `${answer.status}:${answer.reason}` : answer.status, true);
    }
    const open: PurchaseRecord = { ...record, status: 'open', payment: answer.payment, nonce: answer.nonce!, expiry: answer.expiry! };
    update(open);
    return open;
  }

  return {
    async status() {
      const { envelope, leaf } = await verified();
      const { balance } = await deps.chain.wallet();
      return { agentId: leaf.agentId, epoch: envelope.epoch, expiresAt: envelope.expiresAt, leaf, balance, spent: spentInEpoch(deps.store.read(), envelope.epoch.toString()) };
    },
    async buy(url: string): Promise<{ body: unknown; transaction: string; amount: string; resumed: boolean }> {
      const open = deps.store.read().records.find((r) => r.status === 'open');
      if (open) {
        // Finish the earlier payment first: the identical signed bytes cannot pay twice.
        const state = await reconcile(open);
        if (state !== 'dropped') {
          if (open.url === url) {
            try {
              return { ...(await pay(open)), amount: open.amount, resumed: true };
            } catch (error) {
              // Paid, past its expiry and the seller will not deliver: stop retrying, keep it counted.
              if (state === 'used' && error instanceof PurchaseRefused && error.reason !== 'no_response' && deps.now() > open.expiry) {
                update({ ...open, status: 'settled', lastError: error.reason });
              }
              throw error;
            }
          }
          if (state === 'may_settle') throw new PurchaseRefused('earlier_payment_unresolved', 'agent', { url: open.url, expiry: open.expiry });
          update({ ...open, status: 'settled', lastError: 'undelivered' });
        }
      }
      const asked = deps.store.read().records.find((r) => r.status === 'requested');
      if (asked) {
        // The same request again: the device answers with its stored decision.
        // Once its own lease or offer is over it can no longer become a payment.
        if (asked.url !== url && deps.now() <= asked.expiry) throw new PurchaseRefused('earlier_payment_unresolved', 'agent', { url: asked.url, expiry: asked.expiry });
        if (asked.url === url) return { ...(await pay(await askOwner(asked))), amount: asked.amount, resumed: true };
        update({ ...asked, status: 'dropped', lastError: 'abandoned' });
      }
      const { envelope, leaf } = await verified();
      const first = await deps.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
      const header = first.headers.get('payment-required');
      if (first.status !== 402 || !header) throw new PurchaseRefused(`expected_402_got_${first.status}`, 'seller');
      const required = decodePaymentRequiredHeader(header) as PaymentRequired;
      const requirements = required.accepts.find((r) => r.scheme === 'exact' && r.network === deps.network && r.asset === 'CCD');
      if (!requirements) throw new PurchaseRefused('unsupported_requirement', 'agent');
      const { balance: own, nonce } = await deps.chain.wallet();
      const balance = deps.vault ? await deps.vault.balance() : own;
      const epoch = envelope.epoch.toString();
      const verdict = preflight({
        requirements, envelope, leaf, wallet: walletHex, network: deps.network, now: deps.now(),
        spent: spentInEpoch(deps.store.read(), epoch), balance, supervised: Boolean(deps.supervisor && deps.owner),
      });
      if (verdict !== 'ok' && verdict !== 'ask_owner') throw new PurchaseRefused(verdict, 'agent', { payTo: requirements.payTo, amount: requirements.amount });
      const expiry = deps.now() + PAYMENT_TTL;
      const requestId = String(requirements.extra.requestId);
      if (deps.store.read().records.some((r) => r.requestId === requestId)) throw new PurchaseRefused('request_reused', 'agent');
      if (verdict === 'ask_owner') {
        const ownerRequest = await signOwnerRequest(deps.wallet, deps.signKey, { agentId: deps.agentId, epoch, requirements, resource: required.resource! });
        const record: PurchaseRecord = {
          url, epoch, requestId, amount: requirements.amount, payTo: requirements.payTo, nonce: '', expiry: deps.now() + OWNER_TTL + PAYMENT_TTL, status: 'requested', ownerRequest,
          payment: { x402Version: 2, resource: required.resource!, accepted: requirements, payload: {} },
        };
        update(record);
        return { ...(await pay(await askOwner(record))), amount: record.amount, resumed: false };
      }
      let signable: Transaction.Signable;
      if (deps.vault) {
        const params: PayParams = {
          leaf: permission.leaf, index: permission.index, proof: permission.proof, payee: requirements.payTo,
          amount: BigInt(requirements.amount), request: requestMemo(requestId).toString('hex'),
        };
        // The vault has the last word (paused, spent, budget); ask it before signing anything.
        const check = await deps.vault.simulate(deps.wallet, params);
        if (!check.ok) throw new PurchaseRefused(check.reason, 'vault', { payTo: requirements.payTo, amount: requirements.amount });
        const energy = check.energy * 2n > PAY_ENERGY ? check.energy * 2n : PAY_ENERGY;
        signable = buildVaultPay({ vault: deps.vault.address, sender: deps.wallet, sponsor: String(requirements.extra.feePayer), nonce, expiry, params, energy });
      } else {
        signable = buildRequestTransfer({ requirements, sender: deps.wallet, nonce, expiry, requestId });
      }
      const signed = await Transaction.sign(signable, buildBasicAccountSigner(deps.signKey));
      const record: PurchaseRecord = {
        url, epoch, requestId, amount: requirements.amount, payTo: requirements.payTo, nonce: nonce.toString(), expiry, status: 'open',
        payment: {
          x402Version: 2, resource: required.resource!, accepted: requirements,
          payload: { signedTransaction: toJsonSafe(Transaction.toJSON(signed)) as Record<string, unknown> },
        },
      };
      update(record); // Reserved and durable before the payment leaves the agent.
      return { ...(await pay(record)), amount: record.amount, resumed: false };
    },
  };
}
export type Agent = ReturnType<typeof createAgent>;
