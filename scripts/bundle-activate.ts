import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { AccountAddress, BlockHash } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { commitmentData, encodeEnvelope, envelopeHash } from '../packages/protocol/src/bundle.js';
import { bundleLeaves, DEVICE_KEY, OWNER_ACCOUNT, policyToBundle, type BundleFile, type Policy } from '../packages/concordium/src/bundle-file.js';
import { deviceKeyIndex, verifyPresentedPermission } from '../packages/concordium/src/bundle-verify.js';
import { checkCommitment, publishCommitment } from '../packages/concordium/src/commitment.js';
import { assertTestnet, TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';
import { openDevice } from './device.js';

// Activates a daily permission bundle on the ESP32:
//  1. checks on chain that the device key is bound to the owner account;
//  2. streams the leaves; the device recomputes the root and shows every limit;
//  3. after the owner's press, verifies the device signature as a seller would;
//  4. publishes the commitment on testnet and writes the public bundle file.
const PUBLISHER = '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj'; // fee payer only
const [port, policyPath, ...extra] = process.argv.slice(2);
if (!port || !policyPath || extra.length) throw new Error('Usage: npm run bundle:activate -- /dev/cu.PORT|supervisor policies/FILE.json');

const ccd = (micro: bigint) => `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`.replace(/\.?0+$/, '');

async function main(): Promise<void> {
  const policy = JSON.parse(readFileSync(policyPath!, 'utf8')) as Policy;
  const client = new ConcordiumGRPCNodeClient(TESTNET_HOST, TESTNET_PORT, credentials.createSsl(), { timeout: 15000 });
  const status = await client.getConsensusStatus();
  assertTestnet(BlockHash.toHexString(status.genesisBlock));
  const owner = await client.getAccountInfo(AccountAddress.fromBase58(OWNER_ACCOUNT), status.lastFinalizedBlock);
  const slot = deviceKeyIndex(owner, DEVICE_KEY);
  if (!slot) throw new Error('Device key is not bound to the owner account on chain');
  const binding = {
    owner: OWNER_ACCOUNT, deviceKey: DEVICE_KEY, credentialIndex: slot.credential, keyIndex: slot.key,
    accountThreshold: owner.accountThreshold, finalizedBlock: BlockHash.toHexString(status.lastFinalizedBlock),
    finalizedHeight: status.lastFinalizedBlockHeight.toString(),
  };

  const bundle = policyToBundle(policy, Math.floor(Date.now() / 1000));
  const envelope = encodeEnvelope(bundle.envelope);
  const hash = envelopeHash(envelope);
  const e = bundle.envelope;
  const commands = [
    `bundle-begin ${e.epoch} ${e.issuedAt} ${e.expiresAt} ${e.totalBudget} ${e.leafCount}`,
    ...bundle.leafBytes.map((leaf) => `bundle-leaf ${leaf.toString('hex')}`),
    `bundle-commit ${e.root}`,
  ];
  console.error(`\n>>> Bundle epoch ${e.epoch}: budget ${ccd(e.totalBudget)} CCD, ends ${new Date(Number(e.expiresAt) * 1000).toISOString()}`);
  for (const leaf of bundle.leaves) {
    console.error(`    ${leaf.agentId}: day ${ccd(leaf.dailyCap)} CCD, hold up to ${ccd(leaf.perPaymentCap)}, countdown up to ${ccd(leaf.supervisedCap)}, own payments up to ${ccd(leaf.autoCap)}, wallet cap ${ccd(leaf.walletCap)} CCD, badge #${leaf.badge}, pays ${leaf.payees.map((p) => p.label).join(', ')}`);
  }
  console.error(`    The OLED pages through these values (and full wallet and payee addresses). After the last page it shows "Hold: ${hash.slice(0, 8)}": hold the button for 1.5 seconds.\n`);

  // The device's payment key is checked by openDevice before any line is sent.
  const device = openDevice(port!);
  await device.waitConnected(20_000);
  const step = async (command: string, prefix: string, seconds: number): Promise<string> => {
    const reply = await device.exchange<{ line: string } | { refused: string }>(seconds * 1000, (line) => {
      console.error(`device: ${line}`);
      if (line.startsWith(prefix)) return { line };
      // `cancel` answers 'BOOP_STATUS Idle' when nothing is pending.
      if (line.startsWith('BOOP_ERROR ') || (line.startsWith('BOOP_STATUS ') && line !== 'BOOP_STATUS Idle')) return { refused: line };
      return undefined;
    }, command);
    if (!reply) throw new Error(`No ${prefix.trim()} reply (device gone or timed out)`);
    if ('refused' in reply) throw new Error(`Device refused: ${reply.refused}`);
    return reply.line;
  };
  let signature = '';
  try {
    device.send('cancel');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await step(commands[0]!, 'BOOP_BUNDLE_READY', 3);
    for (let index = 1; index < commands.length - 1; index++) await step(commands[index]!, `BOOP_BUNDLE_LEAF ${index}`, 3);
    const pending = await step(commands.at(-1)!, 'BOOP_BUNDLE_PENDING ', 3);
    if (pending.split(' ')[1] !== hash) throw new Error('Device envelope differs from host envelope');
    const [, signedHash, sig] = (await step('', 'BOOP_BUNDLE_SIG ', 190)).split(' ');
    if (signedHash !== hash || !sig) throw new Error('Device signed a different envelope');
    signature = sig;
  } catch (error) {
    device.send('cancel');
    throw error;
  } finally {
    setTimeout(() => device.close(), 200);
  }

  // Seller-equivalent check of every leaf against a fresh read of the owner's keys.
  const fresh = await client.getAccountInfo(AccountAddress.fromBase58(OWNER_ACCOUNT), (await client.getConsensusStatus()).lastFinalizedBlock);
  const leaves = bundleLeaves(bundle);
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (const leaf of leaves) {
    const checked = await verifyPresentedPermission(
      { envelope: envelope.toString('hex'), signature, leaf: leaf.leaf, index: leaf.index, proof: leaf.proof },
      { now, latestEpoch: e.epoch, ownerAccount: fresh },
    );
    if (checked.leaf.agentId !== leaf.agentId) throw new Error('Leaf mismatch');
  }

  const data = commitmentData(envelope);
  const publisherKey = readFileSync(`${homedir()}/boop-secrets/B.signkey`, 'utf8').trim();
  const commitment = await publishCommitment(client, PUBLISHER, publisherKey, data);
  if (!(await checkCommitment(client, commitment.transactionHash, data))) throw new Error('Commitment not found on chain');

  const file: BundleFile & Record<string, unknown> = {
    envelope: envelope.toString('hex'), envelopeHash: hash, signature,
    epoch: e.epoch.toString(), issuedAt: e.issuedAt.toString(), expiresAt: e.expiresAt.toString(),
    leaves, commitment: { ...commitment, data: data.toString('hex') },
    totalBudgetMicroCCD: e.totalBudget.toString(), root: e.root,
    agents: bundle.leaves.map((l) => ({ agentId: l.agentId, wallet: l.wallet, badge: l.badge.toString(), dailyCap: l.dailyCap.toString(), perPaymentCap: l.perPaymentCap.toString(), walletCap: l.walletCap.toString(), autoCap: l.autoCap.toString(), supervisedCap: l.supervisedCap.toString(), payees: l.payees })),
    binding, sellerVerified: true,
    ccdscan: `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${commitment.transactionHash}`,
    activatedAt: new Date().toISOString(),
  };
  const out = `docs/evidence/${new Date().toLocaleDateString('en-CA')}-bundle-epoch-${e.epoch}.json`;
  writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
  console.log(JSON.stringify({ out, envelopeHash: hash, epoch: e.epoch.toString(), commitment: commitment.transactionHash }, null, 2));
}

const watchdog = setTimeout(() => { console.error('Activation exceeded 360 seconds'); process.exit(1); }, 360_000);
try {
  await main();
  clearTimeout(watchdog);
  process.exit(0);
} catch (error) {
  clearTimeout(watchdog);
  console.error(error instanceof Error ? error.message : 'Activation failed');
  process.exit(1);
}
