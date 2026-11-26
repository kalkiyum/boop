import { AccountAddress, BlockHash } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { assertTestnet, TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';
import { checkTestnetRegistry, REGISTRY_SOURCE } from '../packages/concordium/src/testnet-registry.js';

// Fixed testnet endpoint and TLS. No key loading, signing or submission methods.
async function main(): Promise<void> {
  const [publicAddress, devicePublicKey, ...extra] = process.argv.slice(2);
  const registry = publicAddress === '--registry';
  if (extra.length || (devicePublicKey !== undefined && (!publicAddress || registry))) {
    throw new Error('Usage: npm run testnet:check -- [--registry | public-account-address [device-public-key-hex]]');
  }
  if (devicePublicKey !== undefined && !/^[0-9a-f]{64}$/.test(devicePublicKey)) {
    throw new Error('Device public key must be 64 lowercase hexadecimal characters');
  }
  const address = publicAddress === undefined || registry ? undefined : AccountAddress.fromBase58(publicAddress);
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
  if (registry) {
    report.registry = {
      deploymentSource: REGISTRY_SOURCE,
      contracts: await checkTestnetRegistry(client, status.lastFinalizedBlock),
    };
  }
  if (address) {
    // Read the same finalized block as the report, not a moving best block.
    const account = await client.getAccountInfo(address, status.lastFinalizedBlock);
    report.accountChecked = true;
    report.account = {
      address: AccountAddress.toBase58(account.accountAddress),
      balanceMicroCCD: account.accountAmount.microCcdAmount.toString(),
      nextNonce: account.accountNonce.toString(),
    };
    if (devicePublicKey !== undefined) {
      const credentials = Object.entries(account.accountCredentials).map(([index, credential]) => {
        const { threshold, keys } = credential.value.contents.credentialPublicKeys;
        return {
          credentialIndex: Number(index),
          threshold,
          keys: Object.entries(keys).map(([keyIndex, key]) => ({
            keyIndex: Number(keyIndex),
            scheme: key?.schemeId ?? null,
            publicKey: key?.verifyKey ?? null,
            matchesDevice: key?.schemeId === 'Ed25519' && key.verifyKey === devicePublicKey,
          })),
        };
      });
      const keys = credentials.flatMap((credential) => credential.keys);
      let deviceKeyStatus = 'absent';
      if (keys.some((key) => key.matchesDevice)) {
        deviceKeyStatus = 'present';
      } else if (keys.length === 0 || keys.some((key) => key.scheme !== 'Ed25519')) {
        deviceKeyStatus = 'unknown';
      }
      report.credentialCheck = {
        devicePublicKey,
        deviceKeyStatus,
        accountThreshold: account.accountThreshold,
        credentials,
      };
    }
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
