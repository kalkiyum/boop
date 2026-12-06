import { AccountAddress, BlockHash, TransactionHash, type ContractAddress } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { assertTestnet, TESTNET_HOST, TESTNET_PORT } from './network.js';
import { vaultPaymentOutcome } from './vault.js';

/** Connect to the pinned testnet node and refuse any other genesis. */
export async function connectTestnet(): Promise<ConcordiumGRPCNodeClient> {
  const client = new ConcordiumGRPCNodeClient(TESTNET_HOST, TESTNET_PORT, credentials.createSsl(), { timeout: 15_000 });
  assertTestnet(BlockHash.toHexString((await client.getConsensusStatus()).genesisBlock));
  return client;
}

export type TransferOutcome =
  | { state: 'absent' | 'pending' | 'failed' }
  | { state: 'finalized'; sender: string; recipient: string; amount: string; memo?: string };

/**
 * What the chain says about one transfer, or one payment by the given vault
 * (sender: the agent that called it; recipient, amount: what the vault moved;
 * memo: the request it named). Throws when the node cannot answer.
 */
export async function transferOutcome(client: Pick<ConcordiumGRPCNodeClient, 'getBlockItemStatus'>, hash: string, vault?: ContractAddress.Type): Promise<TransferOutcome> {
  let status;
  try {
    status = await client.getBlockItemStatus(TransactionHash.fromHexString(hash));
  } catch (error) {
    // Only an explicit NOT_FOUND means unknown to the node; anything else is an outage.
    if ((error as { code?: unknown }).code === 'NOT_FOUND') return { state: 'absent' };
    throw error;
  }
  if (status.status !== 'finalized') return { state: 'pending' };
  const summary = status.outcome.summary;
  if (summary?.type !== 'accountTransaction' || !('transactionType' in summary)) return { state: 'failed' };
  if (vault && summary.transactionType === 'update') return vaultPaymentOutcome(summary, vault);
  if (summary.transactionType !== 'transfer' && summary.transactionType !== 'transferWithMemo') return { state: 'failed' };
  return {
    state: 'finalized', sender: AccountAddress.toBase58(summary.sender), recipient: AccountAddress.toBase58(summary.transfer.to),
    amount: summary.transfer.amount.microCcdAmount.toString(),
    ...(summary.transactionType === 'transferWithMemo' ? { memo: summary.memo.memo } : {}),
  };
}

/** Finalized block time in Unix seconds: after this, an older expiry can no longer be included. */
export async function finalizedTime(client: Pick<ConcordiumGRPCNodeClient, 'getConsensusStatus' | 'getBlockInfo'>): Promise<number> {
  const block = (await client.getConsensusStatus()).lastFinalizedBlock;
  return Math.floor((await client.getBlockInfo(block)).blockSlotTime.getTime() / 1000);
}
