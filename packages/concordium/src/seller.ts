import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ContractAddress, type AccountInfo } from '@concordium/web-sdk';
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http';
import type { PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse, VerifyResponse } from '@x402/core/types';
import { commitmentData, decodeEnvelope } from '../../protocol/src/bundle.js';
import { accountHex } from './bundle-file.js';
import { checkBadge, type BadgeRecord, type RegistryVerdict } from './agent-badge.js';
import { checkPaymentScope, PermissionRejected, verifyPresentedPermission, type PresentedPermission } from './bundle-verify.js';
import type { TransferOutcome } from './chain.js';
import type { Store } from './json-store.js';
import { VAULT_CONTRACT, vaultWire, type VaultWire } from './vault.js';
import { issueRequestId, memoMatches, requestIdValid, wireTransaction, type WireTransaction } from './x402-payment.js';

// A paid resource that requires both an x402 payment and a Boop permission.
// Every input is judged from the seller's own view: its clock, its highest
// seen epoch per owner, finalized chain state and the on-chain agent badge.

export interface PaymentRecord {
  digest: string; // of the sender-signed payload
  status: 'settling' | 'settled' | 'failed';
  requestId: string;
  path?: string; // the service paid for; a payment buys only that one
  transaction: string; // hash known before submission
  payer: string;
  amount: string;
  response?: { body: unknown; settlement: SettleResponse };
}
export interface SellerState {
  epochs: Record<string, string>;
  payments: Record<string, PaymentRecord>; // keyed by sender:nonce, which settles at most once
}
export const emptySellerState = (): SellerState => ({ epochs: {}, payments: {} });

export interface SellerDeps {
  path: string;
  description: string;
  requirements: Omit<PaymentRequirements, 'extra'> & { extra: { feePayer: string } };
  secret: Buffer;
  now: () => number;
  store: Store<SellerState>;
  deliver: (agentId: string, transaction: string) => unknown | Promise<unknown>;
  facilitator: {
    verify(payload: PaymentPayload, requirements: PaymentRequirements): Promise<VerifyResponse>;
    settle(payload: PaymentPayload, requirements: PaymentRequirements): Promise<SettleResponse>;
  };
  /** Hash of the transaction once the sponsor signature is added (deterministic). */
  transactionHash(payload: PaymentPayload): Promise<string>;
  outcome(hash: string): Promise<TransferOutcome>;
  ownerAccount(ownerHex: string): Promise<Pick<AccountInfo, 'accountThreshold' | 'accountCredentials' | 'accountAddress'>>;
  commitment(hash: string, data: Buffer): Promise<boolean>;
  badge(tokenId: bigint): Promise<BadgeRecord | undefined>;
  fetchCard(uri: string): Promise<Uint8Array>;
  /** Present: also ask Concordium's Agent Registry MCP server (check_badge) after our own check passes. */
  registryBadge?(tokenId: bigint): Promise<RegistryVerdict>;
  /**
   * Present: also accept an agent's sponsored call to this vault's pay entrypoint
   * (the vault pays from the owner's money). Plain transfers still go to the facilitator.
   */
  vault?: {
    address: ContractAddress.Type;
    verify(signed: unknown): Promise<VerifyResponse>;
    settle(signed: unknown): Promise<SettleResponse>;
    transactionHash(signed: unknown): Promise<string>;
  };
  /** Observation hook for evidence; never changes a decision. */
  onDecision?: (entry: Record<string, unknown>) => void;
}

const MAX_HEADER = 12_288;
/** The most execution energy a sponsored vault payment may reserve (the sponsor pays for it). */
const MAX_VAULT_ENERGY = 60_000n;
/** Below this a vault payment cannot complete (live verify also checks it against a simulation). */
const MIN_VAULT_ENERGY = 5_000n;

/** A vault payment seen as the transfer it makes: agent to payee, amount, request memo. */
function vaultAsTransfer(w: VaultWire): WireTransaction {
  return {
    header: { sender: w.header.sender, nonce: w.header.nonce, expiry: w.header.expiry },
    payload: { type: 'vaultPay', toAddress: w.params.payee, amount: w.params.amount.toString(), memo: `0020${w.params.request}` },
  };
}

export function createSeller(deps: SellerDeps) {
  const inFlight = new Set<string>();
  const offer = (requestId: string): PaymentRequirements => ({ ...deps.requirements, extra: { ...deps.requirements.extra, requestId } });

  async function checkPermission(header: unknown, tx: WireTransaction): Promise<{ result: string; agentId?: string; owner?: string; epoch?: bigint }> {
    if (typeof header !== 'string' || header.length > MAX_HEADER) return { result: 'boop_permission_required' };
    let p: PresentedPermission & { commitment: string };
    try {
      p = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
      if (typeof p.envelope !== 'string' || typeof p.signature !== 'string' || typeof p.leaf !== 'string' ||
          typeof p.commitment !== 'string' || !Array.isArray(p.proof)) return { result: 'bad_permission_encoding' };
    } catch { return { result: 'bad_permission_encoding' }; }
    let owner: string;
    try { owner = decodeEnvelope(Buffer.from(p.envelope, 'hex')).owner; } catch { return { result: 'bad_envelope' }; }
    try {
      const { envelope, leaf } = await verifyPresentedPermission(p, {
        now: BigInt(deps.now()), latestEpoch: BigInt(deps.store.read().epochs[owner] ?? '0'), ownerAccount: await deps.ownerAccount(owner),
      });
      const found = { agentId: leaf.agentId, owner, epoch: envelope.epoch };
      // Owner-signed means the device approved it; an unlisted payee there took a hold on the full address.
      const scope = checkPaymentScope(envelope, leaf, {
        sender: accountHex(tx.header.sender), recipient: accountHex(tx.payload.toAddress), amount: BigInt(tx.payload.amount), expiry: BigInt(tx.header.expiry),
      }, { newPayee: tx.payload.type !== 'vaultPay' });
      if (scope !== 'ok') return { result: scope, ...found };
      if (!(await deps.commitment(p.commitment, commitmentData(Buffer.from(p.envelope, 'hex'))))) return { result: 'commitment_missing', ...found };
      const badge = await checkBadge(await deps.badge(leaf.badge), { owner, wallet: leaf.wallet }, deps.fetchCard);
      if (badge !== 'ok' || !deps.registryBadge) return { result: badge, ...found };
      const registry = await deps.registryBadge(leaf.badge);
      deps.onDecision?.({ decision: 'registry_check', agentId: leaf.agentId, badge: leaf.badge.toString(), registry });
      // Unreachable registry service: our own on-chain check above already passed.
      return { result: registry === 'registry_badge_invalid' ? registry : 'ok', ...found };
    } catch (error) {
      if (error instanceof PermissionRejected) return { result: error.reason };
      throw error;
    }
  }

  function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body));
  }
  function deliver(res: ServerResponse, record: PaymentRecord): void {
    send(res, 200, record.response!.body, { 'PAYMENT-RESPONSE': encodePaymentResponseHeader(record.response!.settlement) });
  }
  function refuse(res: ServerResponse, status: number, error: string, extra: Record<string, unknown> = {}): void {
    deps.onDecision?.({ decision: 'refused', error, ...extra });
    send(res, status, { error, ...extra });
  }
  async function settled(key: string, agentId: string): Promise<PaymentRecord> {
    // A delivery failure leaves the record settling; the same payment can be presented again.
    const body = await deps.deliver(agentId, deps.store.read().payments[key]!.transaction);
    const state = deps.store.read();
    const record = state.payments[key]!;
    record.status = 'settled';
    record.response = {
      body,
      settlement: { success: true, network: deps.requirements.network, transaction: record.transaction, payer: record.payer },
    };
    state.payments[key] = record;
    deps.store.write(state);
    return record;
  }
  /** Only the chain decides: exact sender, payee and amount in a finalized block. */
  async function confirmed(record: PaymentRecord): Promise<'yes' | 'no' | 'unknown'> {
    const outcome = await deps.outcome(record.transaction).catch(() => undefined);
    if (outcome?.state === 'finalized') {
      return outcome.sender === record.payer && outcome.recipient === deps.requirements.payTo && outcome.amount === record.amount ? 'yes' : 'no';
    }
    return outcome?.state === 'failed' ? 'no' : 'unknown';
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET' || req.url !== deps.path) { send(res, 404, { error: 'not_found' }); return; }
    const header = req.headers['payment-signature'];
    if (typeof header !== 'string') {
      const required: PaymentRequired = {
        x402Version: 2, accepts: [offer(issueRequestId(deps.secret, deps.now()))],
        resource: { url: `http://${req.headers.host}${deps.path}`, description: deps.description, mimeType: 'application/json' },
      };
      send(res, 402, { error: 'payment_required' }, { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader(required) });
      return;
    }
    let payload: PaymentPayload;
    try {
      if (header.length > MAX_HEADER) throw new Error('too long');
      payload = decodePaymentSignatureHeader(header) as PaymentPayload;
    } catch { refuse(res, 400, 'bad_payment_encoding'); return; }
    const requestId = payload.accepted?.extra?.requestId;
    const signed = (payload.payload as { signedTransaction?: unknown } | undefined)?.signedTransaction;
    let tx = wireTransaction(payload.payload);
    const viaVault = !tx && deps.vault ? vaultWire(signed) : undefined;
    if (viaVault) tx = vaultAsTransfer(viaVault);
    if (!tx || typeof requestId !== 'string') { refuse(res, 402, 'bad_payment'); return; }
    const requirements = offer(requestId);
    if (JSON.stringify(payload.accepted) !== JSON.stringify(requirements)) { refuse(res, 402, 'requirements_mismatch'); return; }
    if (viaVault && (!ContractAddress.equals(viaVault.contract, deps.vault!.address) || viaVault.receiveName !== `${VAULT_CONTRACT}.pay` ||
        viaVault.amount !== 0n || viaVault.header.sponsor !== requirements.extra.feePayer || viaVault.header.energy > MAX_VAULT_ENERGY ||
        viaVault.header.energy < MIN_VAULT_ENERGY)) {
      refuse(res, 402, 'bad_vault_payment'); return;
    }

    const key = `${tx.header.sender}:${tx.header.nonce}`;
    const digest = createHash('sha256').update(JSON.stringify(payload.payload)).digest('hex');
    if (inFlight.has(key)) { refuse(res, 409, 'payment_in_progress'); return; }
    inFlight.add(key);
    try {
      const existing = deps.store.read().payments[key];
      if (existing && existing.status !== 'failed') {
        // Same signed payment again: hand back the recorded result, never settle twice.
        if (existing.digest !== digest || existing.requestId !== requestId || (existing.path ?? deps.path) !== deps.path || existing.amount !== requirements.amount) { refuse(res, 409, 'payment_already_used'); return; }
        if (existing.status === 'settled') { deps.onDecision?.({ decision: 'redelivered', transaction: existing.transaction }); deliver(res, existing); return; }
      }
      if ((!existing || existing.status === 'failed') && !requestIdValid(deps.secret, requestId, deps.now())) { refuse(res, 402, 'request_expired'); return; }
      let sender: string, recipient: string;
      try { sender = accountHex(tx.header.sender); recipient = accountHex(tx.payload.toAddress); } catch { refuse(res, 402, 'bad_payment'); return; }
      const permission = await checkPermission(req.headers['boop-permission'], tx);
      const context = { agentId: permission.agentId, epoch: permission.epoch?.toString(), sender: tx.header.sender, badge: undefined as string | undefined };
      if (existing?.status === 'settling') {
        // A previous attempt ended without a known result: ask the chain first.
        const state = await confirmed(existing);
        if (state === 'yes') { deliver(res, await settled(key, permission.agentId ?? 'unknown')); return; }
        if (state === 'unknown' && tx.header.expiry <= deps.now()) { refuse(res, 503, 'settlement_unknown', { transaction: existing.transaction }); return; }
        if (state === 'no') {
          const s = deps.store.read(); s.payments[key]!.status = 'failed'; deps.store.write(s);
          refuse(res, 402, 'settlement_failed', { transaction: existing.transaction }); return;
        }
      }
      if (permission.result !== 'ok') { refuse(res, 403, permission.result, context); return; }
      // Agent and device payments alike carry this request's memo.
      if ((tx.payload.type !== 'transferWithMemo' && tx.payload.type !== 'vaultPay') || !memoMatches(tx.payload.memo, requestId)) { refuse(res, 402, 'request_memo_mismatch', context); return; }
      if (recipient !== accountHex(requirements.payTo) || BigInt(tx.payload.amount) !== BigInt(requirements.amount)) { refuse(res, 402, 'payment_mismatch', context); return; }

      const verification = viaVault ? await deps.vault!.verify(signed) : await deps.facilitator.verify(payload, requirements);
      if (!verification.isValid) { refuse(res, 402, verification.invalidReason ?? 'verification_failed', context); return; }
      const transaction = viaVault ? await deps.vault!.transactionHash(signed) : await deps.transactionHash(payload);
      const state = deps.store.read();
      state.payments[key] = { digest, status: 'settling', requestId, path: deps.path, transaction, payer: tx.header.sender, amount: tx.payload.amount };
      if (permission.epoch! > BigInt(state.epochs[permission.owner!] ?? '0')) state.epochs[permission.owner!] = permission.epoch!.toString();
      deps.store.write(state); // before anything can reach the chain
      const settlement = viaVault ? await deps.vault!.settle(signed) : await deps.facilitator.settle(payload, requirements);
      const record = state.payments[key]!;
      const result = await confirmed(record);
      if (result === 'yes') {
        deps.onDecision?.({ decision: 'delivered', ...context, transaction });
        deliver(res, await settled(key, permission.agentId!));
        return;
      }
      if (result === 'no') {
        const s = deps.store.read(); s.payments[key]!.status = 'failed'; deps.store.write(s);
        refuse(res, 402, 'settlement_failed', { ...context, transaction }); return;
      }
      refuse(res, 503, 'settlement_unknown', { ...context, transaction, reason: settlement.errorReason });
    } finally {
      inFlight.delete(key);
    }
  };
}
