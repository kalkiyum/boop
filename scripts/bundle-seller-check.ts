// Seller-side checks of real device-signed bundles against finalized testnet
// state: the current bundle is accepted; a superseded bundle, a modified proof,
// a modified leaf, an expired lease and a missing commitment are rejected.
// Usage: npx tsx scripts/bundle-seller-check.ts OLD_BUNDLE.json CURRENT_BUNDLE.json
import { readFileSync } from 'node:fs';
import { AccountAddress, BlockHash } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { commitmentData } from '../packages/protocol/src/bundle.js';
import { OWNER_ACCOUNT, presentFor, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { PermissionRejected, verifyPresentedPermission, type PresentedPermission } from '../packages/concordium/src/bundle-verify.js';
import { checkCommitment } from '../packages/concordium/src/commitment.js';
import { assertTestnet, TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';

const [oldPath, currentPath] = process.argv.slice(2);
if (!oldPath || !currentPath) throw new Error('Usage: bundle-seller-check.ts OLD.json CURRENT.json');
const older = JSON.parse(readFileSync(oldPath, 'utf8')) as BundleFile;
const current = JSON.parse(readFileSync(currentPath, 'utf8')) as BundleFile;

const client = new ConcordiumGRPCNodeClient(TESTNET_HOST, TESTNET_PORT, credentials.createSsl(), { timeout: 15000 });
const status = await client.getConsensusStatus();
assertTestnet(BlockHash.toHexString(status.genesisBlock));
const ownerAccount = await client.getAccountInfo(AccountAddress.fromBase58(OWNER_ACCOUNT), status.lastFinalizedBlock);
const now = BigInt(Math.floor(Date.now() / 1000));
const latestEpoch = BigInt(current.epoch); // The seller has seen the current bundle.

async function outcome(p: PresentedPermission, at = now, epoch = latestEpoch): Promise<string> {
  try {
    const { leaf } = await verifyPresentedPermission(p, { now: at, latestEpoch: epoch, ownerAccount });
    return `accepted:${leaf.agentId}`;
  } catch (error) {
    if (error instanceof PermissionRejected) return `rejected:${error.reason}`;
    throw error;
  }
}
const cur = presentFor(current, 'shopper');
const leaf = Buffer.from(cur.leaf, 'hex');
leaf[leaf.length - 20] = leaf[leaf.length - 20]! ^ 1; // inside the payee address
const cases: [string, string, string][] = [
  ['current bundle, shopper leaf', await outcome(cur), 'accepted:shopper'],
  ['current bundle, researcher leaf', await outcome(presentFor(current, 'researcher')), 'accepted:researcher'],
  ['older bundle after renewal (superseded)', await outcome(presentFor(older, 'shopper')), 'rejected:superseded'],
  ['older bundle before renewal was seen', await outcome(presentFor(older, 'shopper'), now, BigInt(older.epoch)), 'accepted:shopper'],
  ['modified proof', await outcome({ ...cur, proof: cur.proof.map((h) => (h[0] === 'f' ? '0' : 'f') + h.slice(1)) }), 'rejected:bad_proof'],
  ['leaf from the other bundle', await outcome({ ...cur, leaf: presentFor(older, 'shopper').leaf }), 'rejected:bad_proof'],
  ['modified leaf payee', await outcome({ ...cur, leaf: leaf.toString('hex') }), 'rejected:bad_proof'],
  ['expired lease (seller clock at expiresAt)', await outcome(cur, BigInt(current.expiresAt)), 'rejected:expired'],
  ['signature from the older bundle', await outcome({ ...cur, signature: older.signature }), 'rejected:bad_signature'],
];
const commitments = {
  current: await checkCommitment(client, current.commitment.transactionHash, commitmentData(Buffer.from(current.envelope, 'hex'))),
  older: await checkCommitment(client, older.commitment.transactionHash, commitmentData(Buffer.from(older.envelope, 'hex'))),
  currentEnvelopeWithOlderCommitment: await checkCommitment(client, older.commitment.transactionHash, commitmentData(Buffer.from(current.envelope, 'hex'))),
};
const pass = cases.every(([, got, want]) => got === want) && commitments.current && commitments.older && !commitments.currentEnvelopeWithOlderCommitment;
console.log(JSON.stringify({
  checkedAt: new Date().toISOString(), finalizedHeight: status.lastFinalizedBlockHeight.toString(),
  owner: OWNER_ACCOUNT, olderEpoch: older.epoch, currentEpoch: current.epoch,
  cases: cases.map(([name, got, want]) => ({ name, got, want, pass: got === want })), commitments, pass,
}, null, 2));
process.exit(pass ? 0 : 1);
