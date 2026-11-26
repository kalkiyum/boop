import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { verifyHardwareDemo } from '../packages/protocol/src/hardware-demo.js';

const port = process.argv[2];
if (!port) throw new Error('Usage: npm run hardware:demo -- /dev/cu.YOUR_PORT [expected-public-key]');
const expectedKey = process.argv[3];
if (expectedKey && !/^[0-9a-f]{64}$/.test(expectedKey)) throw new Error('Invalid expected public key');
const challenge = randomBytes(32).toString('hex');
const transport = spawn('.venv/bin/python', ['scripts/serial-demo.py', port, challenge], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
let key: string | undefined;
let verified = false;
let rejected = false;
transport.on('error', error => { console.error(error.message); process.exitCode = 1; });
for await (const line of createInterface({ input: transport.stdout })) {
  if (line.startsWith('BOOP_KEY ')) {
    key = line.slice(9);
    console.log(`Device public key: ${key}`);
    if (expectedKey && key !== expectedKey) {
      rejected = true;
      console.error('FAIL: device key changed');
      transport.kill();
    }
  } else if (line === `BOOP_PENDING ${challenge}`) {
    console.log(`OLED should show DEMO 0.05 CCD, data-service, code ${challenge.slice(0, 8)}. Press the button once within 60 seconds.`);
  } else if (line.startsWith('BOOP_SIG ')) {
    const [, received, signature] = line.split(' ');
    verified = !rejected && !!key && received === challenge && !!signature && verifyHardwareDemo(key, challenge, signature);
    if (verified) {
      console.log(JSON.stringify({ type: 'hardware-demo-proof', publicKey: key, challenge, signature }));
      console.log('PASS: device signature verified; changed challenge rejected: ' +
        !verifyHardwareDemo(key!, challenge === '00'.repeat(32) ? '01'.repeat(32) : '00'.repeat(32), signature!));
    } else { rejected = true; console.error('FAIL: invalid device signature'); }
  } else console.log(line);
}
if (!verified || rejected) process.exitCode = 1;
