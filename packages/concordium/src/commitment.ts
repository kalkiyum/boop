import {
  AccountAddress,
  AccountTransactionType,
  BlockHash,
  buildBasicAccountSigner,
  DataBlob,
  signTransaction,
  TransactionExpiry,
  TransactionHash,
  type AccountTransaction,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';

// The bundle commitment is public data ("BOOP1" | epoch | envelope hash) in a
// RegisterData transaction. The publisher only pays the fee: the content is
// device-signed and checked by the seller. Chain data shows that a bundle was
// published and when, but the chain does not enforce which bundle is current.

export async function publishCommitment(
  client: ConcordiumGRPCNodeClient, publisher: string, signKey: string, data: Buffer,
): Promise<{ transactionHash: string; blockHash: string }> {
  const sender = AccountAddress.fromBase58(publisher);
  const nonce = (await client.getNextAccountNonce(sender)).nonce;
  const transaction: AccountTransaction = {
    type: AccountTransactionType.RegisterData,
    header: { sender, nonce, expiry: TransactionExpiry.fromEpochSeconds(BigInt(Math.floor(Date.now() / 1000) + 300)) },
    payload: { data: new DataBlob(Uint8Array.from(data).buffer) },
  };
  const signature = await signTransaction(transaction, buildBasicAccountSigner(signKey));
  const hash = await client.sendAccountTransaction(transaction, signature);
  const outcome = await client.waitForTransactionFinalization(hash, 120_000);
  const summary = outcome.summary;
  if (summary?.type !== 'accountTransaction' || !('transactionType' in summary) || summary.transactionType !== 'registerData') {
    throw new Error('Commitment transaction failed');
  }
  return { transactionHash: TransactionHash.toHexString(hash), blockHash: BlockHash.toHexString(outcome.blockHash) };
}

/** True only for a finalized, successful RegisterData carrying exactly `data`. */
export async function checkCommitment(client: ConcordiumGRPCNodeClient, transactionHash: string, data: Buffer): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(transactionHash)) return false;
  const status = await client.getBlockItemStatus(TransactionHash.fromHexString(transactionHash)).catch(() => undefined);
  if (status?.status !== 'finalized') return false;
  const summary = status.outcome.summary;
  return summary?.type === 'accountTransaction' && 'transactionType' in summary &&
    summary.transactionType === 'registerData' && summary.dataRegistered.data === data.toString('hex');
}

/** As above, and sent by `publisher`: nobody else's copy counts as this log's anchor. Node errors are "not proven". */
export async function checkAnchor(client: ConcordiumGRPCNodeClient, publisher: string, transactionHash: string, data: Buffer): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(transactionHash)) return false;
  const status = await client.getBlockItemStatus(TransactionHash.fromHexString(transactionHash)).catch(() => undefined);
  if (status?.status !== 'finalized') return false;
  const summary = status.outcome.summary;
  return summary?.type === 'accountTransaction' && 'transactionType' in summary && summary.transactionType === 'registerData' &&
    summary.dataRegistered.data === data.toString('hex') && AccountAddress.toBase58(summary.sender) === publisher;
}
