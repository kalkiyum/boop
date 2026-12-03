import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createPublicKey, verify } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { DEVICE_KEY } from '../packages/concordium/src/bundle-file.js';
import type { DeviceResult, SupervisorDevice } from '../packages/concordium/src/supervisor.js';

/** Credential-0 key index of the device key on the owner account. */
export const DEVICE_KEY_INDEX = 1;

export function verifyDeviceSignature(digest: string, signature: string): boolean {
  if (!/^[0-9a-f]{128}$/.test(signature)) return false;
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(DEVICE_KEY, 'hex')]), format: 'der', type: 'spki' });
  return verify(null, Buffer.from(digest, 'hex'), key, Buffer.from(signature, 'hex'));
}

/**
 * One open serial connection to the device, reopened after a disconnect. While
 * a payment is pending it sends `link` heartbeats, but only while the chain
 * answers: otherwise the device drops the payment by itself.
 */
export class DeviceLink implements SupervisorDevice {
  private child: ChildProcessWithoutNullStreams | undefined;
  private ready = false;
  private closed = false;
  private listeners = new Set<(line: string | undefined) => void>();
  onConnect: (() => void) | undefined;
  onLine: ((line: string) => void) | undefined;

  constructor(private readonly port: string, private readonly chainTime: () => Promise<number>, private readonly log: (line: string) => void = (line) => console.error(`device: ${line}`)) {
    this.open();
  }
  private open(): void {
    if (this.closed) return;
    const retry = () => { if (!this.closed) setTimeout(() => this.open(), 2000).unref(); };
    if (!existsSync(this.port)) { retry(); return; }
    const child = spawn('.venv/bin/python', ['scripts/serial-bridge.py', this.port], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    child.stdin.on('error', () => undefined);
    child.stderr.resume(); // Python trace on unplug; the close event says enough.
    child.on('error', () => undefined);
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line === 'BRIDGE_READY') { child.stdin.write('payment-key\n'); return; }
      if (line.startsWith('BOOP_PAYMENT_KEY ')) {
        if (line.slice(17) !== DEVICE_KEY) { this.log('payment key changed; refusing this device'); this.close(); return; }
        if (!this.ready) { this.ready = true; this.log('connected'); this.onConnect?.(); }
        return;
      }
      this.onLine?.(line);
      for (const listener of [...this.listeners]) listener(line);
    });
    child.on('close', () => {
      if (this.ready) this.log('disconnected');
      this.ready = false;
      for (const listener of [...this.listeners]) listener(undefined);
      retry();
    });
  }
  close(): void { this.closed = true; this.ready = false; this.child?.kill(); }
  connected(): boolean { return this.ready; }
  send(line: string): void { if (this.ready) this.child!.stdin.write(`${line}\n`); }
  async waitConnected(ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!this.ready) {
      if (Date.now() > end) throw new Error('Device not connected');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  /** Lines from now until `done` returns a value, the device disconnects or the time is up. */
  private listen<T>(ms: number, done: (line: string) => T | undefined, send: string): Promise<T | undefined> {
    return new Promise((resolve) => {
      const finish = (value: T | undefined) => { clearTimeout(timer); this.listeners.delete(listener); resolve(value); };
      const listener = (line: string | undefined) => {
        if (line === undefined) { finish(undefined); return; }
        const value = done(line);
        if (value !== undefined) finish(value);
      };
      const timer = setTimeout(() => finish(undefined), ms);
      this.listeners.add(listener);
      this.send(send);
    });
  }
  async pay(command: string, expected: { digest: string; recipient: string; sponsor: string }, onApproval: (kind: 'countdown' | 'hold') => void): Promise<DeviceResult> {
    let heartbeat: NodeJS.Timeout | undefined;
    let pending = false;
    const beat = () => { this.chainTime().then((time) => this.send(`link ${expected.digest} ${time}`), () => undefined); };
    const result = await this.listen<DeviceResult>(80_000, (line) => {
      this.log(line);
      const [word, digest = '', third = '', fourth = '', fifth = ''] = line.split(' ');
      if (word === 'BOOP_PAY_PENDING') {
        if (digest !== expected.digest || third !== expected.recipient || fourth !== expected.sponsor) {
          this.send('cancel'); // The device decoded something else.
          return { state: 'refused', reason: 'device_decoded_differently' };
        }
        pending = true;
        onApproval(fifth === 'countdown' ? 'countdown' : 'hold');
        beat();
        heartbeat ??= setInterval(beat, 2000);
        return undefined;
      }
      if (word === 'BOOP_ERROR' && !pending) return { state: 'refused', reason: digest };
      if (digest !== expected.digest) return undefined;
      if (word === 'BOOP_PAYSIG') return { state: 'approved', signature: third };
      if (word !== 'BOOP_PAY_DONE') return undefined;
      if (third === 'vetoed' || third === 'declined' || third === 'expired' || third === 'aborted') return { state: third };
      if (third === 'pending') { pending = true; beat(); heartbeat ??= setInterval(beat, 2000); }
      return undefined; // approved: the signature follows
    }, command);
    clearInterval(heartbeat);
    return result ?? { state: 'lost' };
  }
  async report(digest: string, result: 'paid' | 'failed', transaction?: string): Promise<void> {
    await this.listen(3000, (line) => { this.log(line); return line.startsWith('BOOP_STATUS ') || line.startsWith('BOOP_ERROR ') ? true : undefined; },
      `pay-result ${digest} ${result}${transaction ? ` ${transaction}` : ''}`);
  }
  /** The device's own counters, as it reports them. */
  async state(): Promise<{ values: Record<string, string>; agents: { agentId: string; spent: string }[] } | undefined> {
    const agents: { agentId: string; spent: string }[] = [];
    const collect = (line: string | undefined) => {
      const match = /^BOOP_AGENT (\S+) spent=(\d+) day=\d+$/.exec(line ?? '');
      if (match) agents.push({ agentId: match[1]!, spent: match[2]! });
    };
    this.listeners.add(collect);
    try {
      const values = await this.listen(3000, (line) => (line.startsWith('BOOP_STATE ') ? Object.fromEntries(line.slice(11).split(' ').map((pair) => pair.split('=') as [string, string])) : undefined), 'state');
      if (!values) return undefined;
      await new Promise((resolve) => setTimeout(resolve, 200)); // Its agent lines follow.
      return { values, agents };
    } finally { this.listeners.delete(collect); }
  }
}
