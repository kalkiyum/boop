import { spawn } from 'node:child_process';
import { createPublicKey, verify } from 'node:crypto';
import { createInterface } from 'node:readline';
import { DEVICE_KEY } from '../packages/concordium/src/bundle-file.js';

/** Credential-0 key index of the device key on the owner account. */
export const DEVICE_KEY_INDEX = 1;

function verifyEd25519(publicKey: string, message: Buffer, signature: string): boolean {
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'hex')]), format: 'der', type: 'spki' });
  return verify(null, message, key, Buffer.from(signature, 'hex'));
}

// Starts the serial bridge for one `pay` or `fund` command. `signature` resolves
// after the physical press; `report` then sends the settlement outcome back for
// the OLED (display only).
export function startDevice(port: string, command: string, expected: { digest: string; recipient: string; sponsor: string; prompt: string }) {
  const bridge = spawn('.venv/bin/python', ['scripts/serial-pay.py', port, command], { stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise<void>((resolve) => bridge.on('close', () => resolve()));
  const signature = new Promise<string>((resolve, reject) => {
    bridge.on('error', reject);
    (async () => {
      for await (const line of createInterface({ input: bridge.stdout })) {
        console.error(`device: ${line}`);
        if (line.startsWith('BOOP_PAYMENT_KEY ') && line.slice(17) !== DEVICE_KEY) throw new Error('Device payment key changed');
        if (line.startsWith('BOOP_PAY_PENDING ')) {
          const [, digest = '', recipient = '', sponsor = ''] = line.split(' ');
          if (digest !== expected.digest) throw new Error('Device digest differs from SDK digest');
          if (recipient !== expected.recipient || sponsor !== expected.sponsor) throw new Error('Device decoded different accounts');
          console.error(`\n>>> ${expected.prompt}, code ${digest.slice(0, 8)}. Check it, then press the button once.\n`);
        }
        if (line.startsWith('BOOP_PAYSIG ')) {
          const [, digest, sig] = line.split(' ');
          if (digest !== expected.digest || !sig) continue;
          if (!verifyEd25519(DEVICE_KEY, Buffer.from(digest, 'hex'), sig)) throw new Error('Device signature does not verify');
          resolve(sig);
        }
      }
      throw new Error('No device signature');
    })().catch((error: unknown) => { bridge.kill(); reject(error); });
  });
  const report = async (result: 'paid' | 'failed', transaction?: string) => {
    bridge.stdin.end(`pay-result ${expected.digest} ${result}${transaction ? ` ${transaction}` : ''}\n`);
    await closed;
  };
  return { signature, report };
}
