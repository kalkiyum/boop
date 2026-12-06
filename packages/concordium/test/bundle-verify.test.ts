import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { AccountAddress, type AccountInfo } from '@concordium/web-sdk';
import { bundleSignDigest, buildBundle, encodeEnvelope, merkleProof, type AgentLeaf } from '../../protocol/src/bundle.js';
import { checkPaymentScope, PermissionRejected, verifyPresentedPermission, type SellerContext } from '../src/bundle-verify.js';
import { TESTNET_GENESIS } from '../src/network.js';

// Software stand-in for the device key; test only, no funds or network.
function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'), privateKey };
}
const device = keypair();
const wallet = keypair();
const ownerAddress = AccountAddress.fromBuffer(new Uint8Array(32).fill(0x11).buffer);
const owner = '11'.repeat(32);
function account(keys: Record<number, string>, threshold = 1) {
  return {
    accountAddress: ownerAddress, accountThreshold: 1,
    accountCredentials: { 0: { value: { contents: { credentialPublicKeys: {
      threshold, keys: Object.fromEntries(Object.entries(keys).map(([i, k]) => [i, { schemeId: 'Ed25519', verifyKey: k }])),
    } } } } },
  } as unknown as Pick<AccountInfo, 'accountThreshold' | 'accountCredentials' | 'accountAddress'>;
}
const bound = account({ 0: wallet.publicKey, 1: device.publicKey });

const seller = '33'.repeat(32);
const leaves: AgentLeaf[] = [
  { agentId: 'researcher', wallet: '55'.repeat(32), badge: 7n, dailyCap: 500_000n, perPaymentCap: 100_000n, walletCap: 200_000n, autoCap: 50_000n, supervisedCap: 80_000n, payees: [{ address: seller, label: 'Boop demo API' }] },
  { agentId: 'shopper', wallet: '66'.repeat(32), badge: 8n, dailyCap: 1_000_000n, perPaymentCap: 200_000n, walletCap: 400_000n, autoCap: 100_000n, supervisedCap: 150_000n, payees: [{ address: seller, label: 'Boop demo API' }] },
];
function present(epoch = 2n, signer = device.privateKey, deviceKey = device.publicKey, index = 1) {
  const bundle = buildBundle({
    genesis: TESTNET_GENESIS, owner, deviceKey, epoch, issuedAt: 1_800_000_000n, expiresAt: 1_800_050_000n, totalBudget: 1_500_000n,
  }, leaves);
  const envelope = encodeEnvelope(bundle.envelope);
  const signature = sign(null, bundleSignDigest(owner, envelope), signer).toString('hex');
  return {
    bundle,
    presented: { envelope: envelope.toString('hex'), signature, leaf: bundle.leafBytes[index]!.toString('hex'), index, proof: merkleProof(bundle.leafBytes, index) },
  };
}
const ctx: SellerContext = { now: 1_800_001_000n, latestEpoch: 2n, ownerAccount: bound };
async function rejects(promise: Promise<unknown>, reason: string) {
  await assert.rejects(promise, (error: unknown) => error instanceof PermissionRejected && error.reason === reason);
}

test('valid device-signed bundle and leaf are accepted against on-chain keys', async () => {
  const { presented } = present();
  const { envelope, leaf } = await verifyPresentedPermission(presented, ctx);
  assert.equal(leaf.agentId, 'shopper');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: seller, amount: 50_000n, expiry: 1_800_001_300n }), 'ok');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: '44'.repeat(32), amount: 50_000n, expiry: 1_800_001_300n }), 'payee_not_allowed');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: seller, amount: 200_001n, expiry: 1_800_001_300n }), 'amount_over_cap');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: seller, amount: 100_001n, expiry: 1_800_001_300n }), 'ok'); // owner, through the device
  assert.equal(checkPaymentScope(envelope, leaf, { sender: leaf.wallet, recipient: seller, amount: 100_001n, expiry: 1_800_001_300n }), 'amount_over_cap');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: seller, amount: 1n, expiry: 1_800_050_001n }), 'expiry_after_bundle');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: leaf.wallet, recipient: seller, amount: 50_000n, expiry: 1_800_001_300n }), 'ok');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: seller, recipient: seller, amount: 1n, expiry: 1n }), 'sender_not_authorized');
  // An owner payment may go to an unlisted payee when asked (the device shows it and needs a hold); the agent's wallet may not.
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: '44'.repeat(32), amount: 50_000n, expiry: 1_800_001_300n }, { newPayee: true }), 'ok');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: leaf.wallet, recipient: '44'.repeat(32), amount: 50_000n, expiry: 1_800_001_300n }, { newPayee: true }), 'payee_not_allowed');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: owner, amount: 1n, expiry: 1_800_001_300n }, { newPayee: true }), 'payee_not_allowed');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: leaf.wallet, amount: 1n, expiry: 1_800_001_300n }, { newPayee: true }), 'payee_not_allowed');
  assert.equal(checkPaymentScope(envelope, leaf, { sender: owner, recipient: '44'.repeat(32), amount: 200_001n, expiry: 1_800_001_300n }, { newPayee: true }), 'amount_over_cap');
  // Another agent's wallet cannot present this agent's leaf.
  assert.equal(checkPaymentScope(envelope, leaf, { sender: '55'.repeat(32), recipient: seller, amount: 1n, expiry: 1n }), 'sender_not_authorized');
});

test('modified proof or leaf is rejected', async () => {
  const { presented } = present();
  await rejects(verifyPresentedPermission({ ...presented, proof: ['00'.repeat(32)] }, ctx), 'bad_proof');
  await rejects(verifyPresentedPermission({ ...presented, index: 0 }, ctx), 'bad_proof');
  const leaf = Buffer.from(presented.leaf, 'hex');
  leaf[19] = leaf[19]! ^ 1; // perPaymentCap byte
  await rejects(verifyPresentedPermission({ ...presented, leaf: leaf.toString('hex') }, ctx), 'bad_proof');
});

test('expired lease and superseded bundle are rejected', async () => {
  const { presented } = present();
  await rejects(verifyPresentedPermission(presented, { ...ctx, now: 1_800_050_000n }), 'expired');
  await rejects(verifyPresentedPermission(presented, { ...ctx, now: 1_799_990_000n }), 'not_yet_valid');
  await rejects(verifyPresentedPermission(presented, { ...ctx, latestEpoch: 3n }), 'superseded');
});

test('signature must come from the device key enrolled on the owner account', async () => {
  const forged = present(2n, wallet.privateKey).presented; // right slot, wrong signer
  await rejects(verifyPresentedPermission(forged, ctx), 'bad_signature');
  const stranger = keypair();
  await rejects(verifyPresentedPermission(present(2n, stranger.privateKey, stranger.publicKey).presented, ctx), 'device_not_bound');
  await rejects(verifyPresentedPermission(present().presented, { ...ctx, ownerAccount: account({ 0: wallet.publicKey }) }), 'device_not_bound');
  // Owner raised the threshold: a device signature alone is no longer enough.
  await rejects(verifyPresentedPermission(present().presented, { ...ctx, ownerAccount: account({ 0: wallet.publicKey, 1: device.publicKey }, 2) }), 'bad_signature');
  const { presented } = present();
  const envelope = Buffer.from(presented.envelope, 'hex');
  envelope[140] = envelope[140]! ^ 1; // totalBudget changed after signing
  await rejects(verifyPresentedPermission({ ...presented, envelope: envelope.toString('hex') }, ctx), 'bad_signature');
  const wrongNet = Buffer.from(presented.envelope, 'hex');
  wrongNet[14] = wrongNet[14]! ^ 1;
  await rejects(verifyPresentedPermission({ ...presented, envelope: wrongNet.toString('hex') }, ctx), 'wrong_network');
});
