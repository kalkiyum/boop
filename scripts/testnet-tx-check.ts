import { BlockHash, TransactionHash } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { assertTestnet, TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';

// Read-only: finalized status and outcome of one testnet transaction.
const [hash] = process.argv.slice(2);
if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('Usage: npm run testnet:tx -- TRANSACTION_HASH');
const client = new ConcordiumGRPCNodeClient(TESTNET_HOST, TESTNET_PORT, credentials.createSsl(), { timeout: 15000 });
const status = await client.getConsensusStatus();
assertTestnet(BlockHash.toHexString(status.genesisBlock));
const outcome = await client.waitForTransactionFinalization(TransactionHash.fromHexString(hash), 30_000);
const block = await client.getBlockInfo(outcome.blockHash);
console.log(JSON.stringify({
  checkedAt: new Date().toISOString(), network: 'testnet', transactionHash: hash,
  finalizedBlock: BlockHash.toHexString(outcome.blockHash), blockHeight: block.blockHeight.toString(),
  blockSlotTime: block.blockSlotTime.toISOString(), summary: outcome.summary,
}, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
process.exit(0);
