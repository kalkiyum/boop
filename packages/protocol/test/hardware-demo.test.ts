import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { hardwareDemoBytes, verifyHardwareDemo } from '../src/hardware-demo.js';

const nonce = '01'.repeat(32);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

test('demo encoding has explicit domain, network, asset, recipient, amount and challenge', () => {
  assert.equal(hardwareDemoBytes(nonce).toString(),
    `["boop:hardware-demo:v1","testnet","CCD","data-service","50000","${nonce}"]`);
  assert.throws(() => hardwareDemoBytes('00'));
  assert.throws(() => hardwareDemoBytes('AA'.repeat(32)));
});

test('signature binds every displayed field and challenge', () => {
  const message = hardwareDemoBytes(nonce);
  const signature = sign(null, message, privateKey).toString('hex');
  assert.equal(verifyHardwareDemo(pub, nonce, signature), true);
  assert.equal(verifyHardwareDemo(pub, '02'.repeat(32), signature), false);
  for (const [from, to] of [['hardware-demo:v1', 'payment:v1'], ['testnet', 'mainnet'],
    ['CCD', 'USD'], ['data-service', 'attacker'], ['50000', '50001']]) {
    const changed = sign(null, Buffer.from(message.toString().replace(from!, to!)), privateKey).toString('hex');
    assert.equal(verifyHardwareDemo(pub, nonce, changed), false);
  }
  assert.equal(verifyHardwareDemo('00'.repeat(32), nonce, signature), false);
  assert.equal(verifyHardwareDemo(pub, nonce, 'ff'.repeat(64)), false);
  assert.equal(verifyHardwareDemo(pub, nonce, signature + '00'), false);
});

test('retained ESP32 signature matches the host encoding', async () => {
  const { readFile } = await import('node:fs/promises');
  const proof = JSON.parse(await readFile(new URL('../../../firmware/diagnostics/2026-11-25-signing-proof.json', import.meta.url), 'utf8'));
  assert.equal(verifyHardwareDemo(proof.publicKey, proof.challenge, proof.signature), true);
  assert.equal(verifyHardwareDemo(proof.publicKey, 'ff'.repeat(32), proof.signature), false);
});
