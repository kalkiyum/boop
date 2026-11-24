import { createPublicKey, verify } from 'node:crypto';

const hex32 = /^[0-9a-f]{64}$/;
export function hardwareDemoBytes(challenge: string): Buffer {
  if (!hex32.test(challenge)) throw new Error('Invalid demo challenge');
  return Buffer.from(JSON.stringify([
    'boop:hardware-demo:v1', 'testnet', 'CCD', 'data-service', '50000', challenge,
  ]));
}

/** Demo proof only. Does not authorize a payment or establish owner identity. */
export function verifyHardwareDemo(publicKey: string, challenge: string, signature: string): boolean {
  if (!hex32.test(publicKey) || !hex32.test(challenge) || !/^[0-9a-f]{128}$/.test(signature)) return false;
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'hex')]),
    format: 'der', type: 'spki',
  });
  return verify(null, hardwareDemoBytes(challenge), key, Buffer.from(signature, 'hex'));
}
