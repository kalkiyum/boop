import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildBundle,
  checkLeafSet,
  decodeEnvelope,
  decodeLeaf,
  encodeEnvelope,
  encodeLeaf,
  ENVELOPE_SIZE,
  envelopeHash,
  merkleProof,
  merkleRoot,
  verifyMerkleProof,
  type AgentLeaf,
} from '../src/bundle.js';

const owner = '11'.repeat(32);
const base = {
  genesis: '4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796',
  owner, deviceKey: '22'.repeat(32), epoch: 1n, issuedAt: 1_800_000_000n, expiresAt: 1_800_086_400n,
  totalBudget: 2_000_000n,
};
const leaf = (agentId: string, payees = [{ address: '33'.repeat(32), label: 'Seller A' }]): AgentLeaf => ({
  agentId, wallet: Buffer.alloc(32, agentId).toString('hex'), badge: 1628n,
  dailyCap: 1_000_000n, perPaymentCap: 100_000n, walletCap: 300_000n, autoCap: 50_000n, supervisedCap: 80_000n, payees,
});

test('leaf encoding round-trips and matches the fixed byte layout', () => {
  const bytes = encodeLeaf(leaf('ab'), owner);
  assert.equal(bytes.toString('hex'),
    '03' + '02' + '6162' + '6162'.repeat(16) + '000000000000065c' + '00000000000f4240' + '00000000000186a0' + '00000000000493e0' + '000000000000c350' + '0000000000013880' + '01' + '33'.repeat(32) + '08' + Buffer.from('Seller A').toString('hex'));
  assert.deepEqual(decodeLeaf(bytes, owner), leaf('ab'));
  assert.throws(() => decodeLeaf(Buffer.concat([bytes, Buffer.from([0])]), owner), /Trailing/);
});

test('golden vector shared with the firmware', () => {
  const bundle = buildBundle(base, [leaf('alpha'), leaf('beta', [{ address: '44'.repeat(32), label: 'Seller B' }]), leaf('gamma')]);
  const envelope = encodeEnvelope(bundle.envelope);
  assert.equal(envelope.length, ENVELOPE_SIZE);
  assert.equal(bundle.envelope.root, '3c08f05b14e1e4fd762a0a04b2c2df193ba1279d220e9689638fbb2f38619bcf');
  assert.equal(envelopeHash(envelope), '37bd97460d48dec2c5e95a8d97e5ed0bba6d2d62c927f196fa9dd10cb7423f61'); // Recomputed independently with Python hashlib.
});

test('rejects duplicate, unsorted and out-of-range leaves', () => {
  assert.throws(() => checkLeafSet([leaf('a'), leaf('a')], owner, 2_000_000n), /Duplicate agent/);
  assert.throws(() => checkLeafSet([leaf('b'), leaf('a')], owner, 2_000_000n), /sorted/);
  assert.throws(() => checkLeafSet([leaf('a')], owner, 999_999n), /exceeds total/);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), perPaymentCap: 1_000_001n, dailyCap: 2_000_000n, walletCap: 1_000_001n }], owner, 2_000_000n), /Per-payment/);
  assert.throws(() => checkLeafSet([leaf('a', [{ address: owner, label: 'Self' }])], owner, 2_000_000n), /Owner account/);
  assert.throws(() => checkLeafSet([leaf('a', [{ address: '44'.repeat(32), label: 'B' }, { address: '33'.repeat(32), label: 'A' }])], owner, 2_000_000n), /sorted/);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), walletCap: 49_999n }], owner, 2_000_000n), /Wallet cap/);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), walletCap: 1_000_001n, dailyCap: 2_000_000n }], owner, 2_000_000n), /Wallet cap/);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), autoCap: 0n }], owner, 2_000_000n), /Unattended cap/);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), autoCap: 100_001n }], owner, 2_000_000n), /Unattended cap/);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), supervisedCap: 100_001n }], owner, 2_000_000n), /Supervised cap/);
  checkLeafSet([{ ...leaf('a'), supervisedCap: 0n }], owner, 2_000_000n);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), wallet: owner }], owner, 2_000_000n), /agent wallet/);
  assert.throws(() => checkLeafSet([{ ...leaf('a'), wallet: '33'.repeat(32) }], owner, 2_000_000n), /its own payee/);
  assert.throws(() => checkLeafSet([leaf('a'), { ...leaf('b'), wallet: leaf('a').wallet }], owner, 2_000_000n), /share a wallet/);
  assert.throws(() => checkLeafSet([leaf('Bad_Id')], owner, 2_000_000n), /agent id/);
  assert.throws(() => checkLeafSet([leaf('a', [{ address: '33'.repeat(32), label: 'x‮y' }])], owner, 2_000_000n), /label/);
});

test('envelope rejects lifetimes over one day and malformed windows', () => {
  const bundle = buildBundle(base, [leaf('a')]);
  assert.throws(() => encodeEnvelope({ ...bundle.envelope, expiresAt: base.issuedAt + 86_401n }), /one day/);
  assert.throws(() => encodeEnvelope({ ...bundle.envelope, expiresAt: base.issuedAt }), /validity/);
  assert.throws(() => encodeEnvelope({ ...bundle.envelope, epoch: 0n }), /Epoch/);
  assert.deepEqual(decodeEnvelope(encodeEnvelope(bundle.envelope)), bundle.envelope);
});

test('every proof verifies for 1..4 leaves; modified proofs, leaves and indices fail', () => {
  const ids = ['a', 'b', 'c', 'd'];
  for (let count = 1; count <= 4; ++count) {
    const bytes = ids.slice(0, count).map((id) => encodeLeaf(leaf(id), owner));
    const root = merkleRoot(bytes).toString('hex');
    for (let i = 0; i < count; ++i) {
      const proof = merkleProof(bytes, i);
      assert.ok(verifyMerkleProof(bytes[i]!, i, count, proof, root), `count ${count} index ${i}`);
      const tampered = Buffer.from(bytes[i]!);
      tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
      assert.equal(verifyMerkleProof(tampered, i, count, proof, root), false);
      if (proof.length) {
        const flipped = proof.map((p, j) => (j === 0 ? (p[0] === '0' ? '1' : '0') + p.slice(1) : p));
        assert.equal(verifyMerkleProof(bytes[i]!, i, count, flipped, root), false);
        assert.equal(verifyMerkleProof(bytes[i]!, i, count, proof.slice(1), root), false);
      }
      assert.equal(verifyMerkleProof(bytes[i]!, i, count, [...proof, '00'.repeat(32)], root), false);
      if (count > 1) assert.equal(verifyMerkleProof(bytes[i]!, (i + 1) % count, count, proof, root), false);
    }
  }
});
