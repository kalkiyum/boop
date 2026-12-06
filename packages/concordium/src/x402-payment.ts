import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AccountAddress, CcdAmount, DataBlob, SequenceNumber, TransactionExpiry } from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import type { PaymentRequirements } from '@x402/core/types';

/** Memo that binds a payment to one seller-issued request; also the device request id. */
export function requestMemo(requestId: string): Buffer {
  return createHash('sha256').update(`boop:request:v1|${requestId}`).digest();
}

/** Stateless request ids: "<expiry>.<random>.<mac>", recognised only by the issuing seller. */
export function issueRequestId(secret: Buffer, now: number, ttl = 300): string {
  const body = `${now + ttl}.${randomBytes(12).toString('hex')}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('hex')}`;
}
export function requestIdValid(secret: Buffer, id: unknown, now: number): boolean {
  if (typeof id !== 'string') return false;
  const match = /^(\d{1,12})\.([0-9a-f]{24})\.([0-9a-f]{64})$/.exec(id);
  if (!match) return false;
  const mac = createHmac('sha256', secret).update(`${match[1]}.${match[2]}`).digest();
  return timingSafeEqual(mac, Buffer.from(match[3]!, 'hex')) && Number(match[1]) > now;
}

export function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value > BigInt(Number.MAX_SAFE_INTEGER) ? value.toString() : Number(value);
  if (Array.isArray(value)) return value.map(toJsonSafe);
  // Keep the SDK's own JSON forms (addresses, amounts, memos).
  if (value !== null && typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return toJsonSafe((value as { toJSON(): unknown }).toJSON());
  }
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSafe(v)]));
  return value;
}

/** Sponsored transfer with the request memo, from the agent wallet or the owner account. */
export function buildRequestTransfer(p: { requirements: PaymentRequirements; sender: string; nonce: bigint; expiry: number; requestId: string }) {
  const memo = requestMemo(p.requestId);
  const signable = Transaction.transfer(
    { toAddress: AccountAddress.fromBase58(p.requirements.payTo), amount: CcdAmount.fromMicroCcd(BigInt(p.requirements.amount)) },
    new DataBlob(Uint8Array.from(memo).buffer),
  ).addMetadata({ sender: AccountAddress.fromBase58(p.sender), nonce: SequenceNumber.create(p.nonce), expiry: TransactionExpiry.fromEpochSeconds(BigInt(p.expiry)) })
    .addSponsor(AccountAddress.fromBase58(String(p.requirements.extra.feePayer)))
    .build();
  if (signable.version !== 1) throw new Error('Expected V1 sponsored transaction');
  return signable;
}

/** Fields of the sender-signed transaction as they travel in the x402 payload. */
export interface WireTransaction {
  header: { sender: string; nonce: number; expiry: number };
  payload: { type: string; toAddress: string; amount: string; memo?: string };
}
export function wireTransaction(payload: unknown): WireTransaction | undefined {
  const tx = (payload as { signedTransaction?: WireTransaction } | undefined)?.signedTransaction;
  if (!tx || typeof tx !== 'object' || typeof tx.header?.sender !== 'string' || !Number.isSafeInteger(tx.header.nonce) ||
      !Number.isSafeInteger(tx.header.expiry) || typeof tx.payload?.type !== 'string' || typeof tx.payload.toAddress !== 'string' ||
      !/^[0-9]{1,20}$/.test(String(tx.payload.amount))) return undefined;
  return tx;
}
/** DataBlob JSON is a hex string with a 2-byte length prefix. */
export function memoMatches(memo: unknown, requestId: string): boolean {
  return memo === `0020${requestMemo(requestId).toString('hex')}`;
}

/**
 * Hash the node reports for a fully signed sponsored transaction. It covers the whole
 * block item; the SDK's getAccountTransactionHash omits the block item prefix, so its
 * value never appears on chain (seen on testnet, transaction d7d367e1).
 */
export function blockItemHash(sponsored: unknown): string {
  const final = Transaction.finalize(Transaction.signableFromJSON(sponsored as never));
  return createHash('sha256').update(Transaction.serializeBlockItem(final)).digest('hex');
}
