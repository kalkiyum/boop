import { AccountAddress, BlockHash } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { assertTestnet, TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';

// Fixed testnet endpoint and TLS. No key loading, signing or submission methods.
async function main(): Promise<void> {
  if (process.argv.length > 3) throw new Error('Usage: npm run testnet:check -- [public-account-address]');
  const address = process.argv[2] ? AccountAddress.fromBase58(process.argv[2]) : undefined;
  const client = new ConcordiumGRPCNodeClient(TESTNET_HOST, TESTNET_PORT, credentials.createSsl(), { timeout: 15000 });
  const status = await client.getConsensusStatus();
  const genesis = BlockHash.toHexString(status.genesisBlock);
  assertTestnet(genesis);
  const report: Record<string, unknown> = {
    checkedAt: new Date().toISOString(),
    sdk: '@concordium/web-sdk@12.0.3',
    endpoint: `${TESTNET_HOST}:${TESTNET_PORT}`, tls: true,
    network: 'testnet', genesis,
    finalizedBlock: BlockHash.toHexString(status.lastFinalizedBlock),
    finalizedHeight: status.lastFinalizedBlockHeight.toString(),
    protocolVersion: status.protocolVersion.toString(),
    accountChecked: false, transactionSubmitted: false,
  };
  if (address) {
    // Read the same finalized block as the report, not a moving best block.
    const account = await client.getAccountInfo(address, status.lastFinalizedBlock);
    report.accountChecked = true;
    report.account = {
      address: AccountAddress.toBase58(account.accountAddress),
      balanceMicroCCD: account.accountAmount.microCcdAmount.toString(),
      nextNonce: account.accountNonce.toString(),
    };
  }
  console.log(JSON.stringify(report, null, 2));
}

// Bound the CLI even if transport cleanup/connection establishment hangs.
const watchdog = setTimeout(() => {
  console.error('Testnet check exceeded 40 seconds');
  process.exit(1);
}, 40000);
try {
  await main();
  clearTimeout(watchdog);
  process.exit(0);
} catch (error) {
  clearTimeout(watchdog);
  console.error(error instanceof Error ? error.message : 'Testnet check failed');
  process.exit(1);
}
