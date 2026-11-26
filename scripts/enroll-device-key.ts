import { readFileSync } from 'node:fs';
import {
  AccountAddress,
  BlockHash,
  buildAccountSigner,
  convertEnergyToMicroCcd,
  getAccountTransactionSignDigest,
  getEnergyCost,
  parseWallet,
  signTransaction,
  TransactionHash,
} from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { buildKeyUpdate, checkWalletExport, planDeviceKeyAddition } from '../packages/concordium/src/enrollment.js';
import { assertTestnet, TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';

// Adds the ESP32 payment candidate to a separate throwaway testnet account.
// Dry run by default. Submission needs --submit CODE from the dry-run review.
// The wallet export holds a signing key: it is read here, never printed or copied.
const PINNED_DEVICE_KEY = JSON.parse(
  readFileSync(new URL('../firmware/diagnostics/2026-11-27-payment-key.json', import.meta.url), 'utf8'),
).paymentCandidatePublicKey as string;

async function main(): Promise<void> {
  const [exportPath, devicePublicKey, flag, code, ...extra] = process.argv.slice(2);
  if (!exportPath || !devicePublicKey || extra.length || (flag !== undefined && (flag !== '--submit' || !code))) {
    throw new Error('Usage: npm run enroll:device -- WALLET_EXPORT_PATH DEVICE_PUBLIC_KEY_HEX [--submit CONFIRMATION_CODE]');
  }
  if (devicePublicKey !== PINNED_DEVICE_KEY) {
    throw new Error('Device key does not match the pinned ESP32 payment candidate in firmware/diagnostics');
  }
  const wallet = parseWallet(readFileSync(exportPath, 'utf8'));
  const exported = checkWalletExport(wallet);

  const client = new ConcordiumGRPCNodeClient(TESTNET_HOST, TESTNET_PORT, credentials.createSsl(), { timeout: 15000 });
  const status = await client.getConsensusStatus();
  assertTestnet(BlockHash.toHexString(status.genesisBlock));
  const block = status.lastFinalizedBlock;
  const account = await client.getAccountInfo(AccountAddress.fromBase58(exported.address), block);
  const plan = planDeviceKeyAddition(account, exported.verifyKey, devicePublicKey);

  const expiry = BigInt(Math.floor(Date.now() / 1000) + 600);
  const transaction = buildKeyUpdate(plan, account.accountNonce.value, expiry);
  const energy = getEnergyCost(transaction.type, transaction.payload, 1n);
  const fee = convertEnergyToMicroCcd(energy, await client.getBlockChainParameters(block));
  const balance = account.accountAmount.microCcdAmount;
  const review = {
    network: 'testnet', finalizedHeight: status.lastFinalizedBlockHeight.toString(),
    ...plan,
    nonce: account.accountNonce.value.toString(),
    energy: energy.value.toString(),
    estimatedFeeMicroCCD: fee.microCcdAmount.toString(),
    balanceMicroCCD: balance.toString(),
    signDigest: getAccountTransactionSignDigest(transaction, 1n).toString('hex'),
  };
  if (balance < fee.microCcdAmount) throw new Error(`Balance ${balance} microCCD does not cover fee ${fee.microCcdAmount}`);

  if (flag !== '--submit') {
    console.log(JSON.stringify({ ...review, dryRun: true, transactionSubmitted: false }, null, 2));
    console.log(`Review the keys above. To submit: --submit ${plan.confirmationCode}`);
    return;
  }
  if (code !== plan.confirmationCode) throw new Error('Confirmation code does not match the current plan; rerun the dry run');

  const signature = await signTransaction(transaction, buildAccountSigner(wallet));
  const hash = await client.sendAccountTransaction(transaction, signature);
  const hashHex = TransactionHash.toHexString(hash);
  console.error(`Submitted ${hashHex}; waiting for finalization`);
  const outcome = await client.waitForTransactionFinalization(hash, 120_000);
  const summary = outcome.summary;
  const success = summary?.type === 'accountTransaction' && 'transactionType' in summary
    && summary.transactionType === 'updateCredentialKeys';

  const after = await client.getAccountInfo(account.accountAddress, outcome.blockHash);
  const credential = after.accountCredentials[0]?.value.contents.credentialPublicKeys;
  const finalKeys = Object.fromEntries(Object.entries(credential?.keys ?? {}).map(([i, k]) => [i, k?.verifyKey ?? null]));
  const devicePresent = finalKeys[plan.deviceKeyIndex] === devicePublicKey;
  console.log(JSON.stringify({
    ...review, dryRun: false, transactionSubmitted: true,
    transactionHash: hashHex,
    explorer: `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${hashHex}`,
    finalizedBlock: BlockHash.toHexString(outcome.blockHash),
    outcome: success ? 'success' : summary,
    finalCredentialKeys: finalKeys,
    finalCredentialThreshold: credential?.threshold ?? null,
    finalAccountThreshold: after.accountThreshold,
    deviceKeyStatus: devicePresent ? 'present' : 'absent',
  }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
  if (!success || !devicePresent) process.exitCode = 1;
}

// Bound the CLI even if transport cleanup hangs; gRPC keeps the process alive.
const watchdog = setTimeout(() => {
  console.error('Enrollment exceeded 180 seconds');
  process.exit(1);
}, 180_000);
try {
  await main();
  clearTimeout(watchdog);
  process.exit(process.exitCode ?? 0);
} catch (error) {
  clearTimeout(watchdog);
  console.error(error instanceof Error ? error.message : 'Enrollment failed');
  process.exit(1);
}
