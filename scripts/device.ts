import { createPublicKey, verify } from 'node:crypto';
import { DEVICE_KEY } from '../packages/concordium/src/bundle-file.js';
import type { DeviceResult, SupervisorDevice } from '../packages/concordium/src/supervisor.js';
import { RelayTransport, UsbTransport, type LinkKind, type Transport, type TransportEvents } from './transport.js';

/** Credential-0 key index of the device key on the owner account. */
export const DEVICE_KEY_INDEX = 1;

export function verifyDeviceSignature(digest: string, signature: string): boolean {
  if (!/^[0-9a-f]{128}$/.test(signature)) return false;
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(DEVICE_KEY, 'hex')]), format: 'der', type: 'spki' });
  return verify(null, Buffer.from(digest, 'hex'), key, Buffer.from(signature, 'hex'));
}

/**
 * The board, over whichever link is up: USB is preferred, Wi-Fi is the
 * fallback, and scripts can borrow the supervisor's link through the relay.
 * Each new link is checked for the enrolled payment key before use. While a
 * payment is pending it sends `link` heartbeats, but only while the chain
 * answers: otherwise the device drops the payment by itself.
 */
export class DeviceLink implements SupervisorDevice {
  private readonly ready = new Set<Transport>();
  private active: Transport | undefined;
  private closed = false;
  private listeners = new Set<(line: string | undefined) => void>();
  private watchers = new Set<(line: string | undefined) => void>();
  onConnect: (() => void) | undefined;
  onLine: ((line: string) => void) | undefined;
  /** Why the last link could not be used, for people. */
  problem: string | undefined;

  private readonly events: TransportEvents;
  constructor(private readonly transports: Transport[], private readonly chainTime: () => Promise<number>, private readonly log: (line: string) => void = (line) => console.error(`device: ${line}`)) {
    this.events = {
      open: (t) => { t.send('payment-key'); },
      line: (t, line) => {
        if (line.startsWith('BOOP_PAYMENT_KEY ')) {
          if (line.slice(17) !== DEVICE_KEY) { this.problem = 'payment key changed; refusing this device'; this.log(`${t.kind}: ${this.problem}`); this.ready.delete(t); t.stop(); return; }
          if (!this.ready.has(t)) { this.ready.add(t); this.choose(); }
        }
        if (t !== this.active) return;
        for (const watch of [...this.watchers]) watch(line);
        if (line.startsWith('BOOP_PAYMENT_KEY ')) return;
        this.onLine?.(line);
        for (const listener of [...this.listeners]) listener(line);
      },
      closed: (t, why) => {
        this.ready.delete(t);
        if (t !== this.active) return;
        this.active = undefined;
        this.log(`disconnected (${t.kind}${why ? `: ${why}` : ''})`);
        for (const listener of [...this.listeners]) listener(undefined);
        for (const watch of [...this.watchers]) watch(undefined);
        this.choose();
      },
    };
    for (const t of transports) t.start(this.events);
  }
  /** A link set up later, such as Wi-Fi after pairing; least preferred. */
  add(t: Transport): void { this.transports.push(t); t.start(this.events); }
  /** Use the most preferred link; switch only between exchanges. */
  private choose(): void {
    if (this.closed) return;
    const best = this.transports.find((t) => this.ready.has(t));
    if (!best || best === this.active) return;
    if (this.active && (this.listeners.size || this.watchers.size)) return;
    const from = this.active;
    this.active = best;
    this.problem = undefined;
    this.log(from ? `switched from ${from.kind} to ${best.kind}` : `connected over ${best.kind}${best.detail() ? ` (${best.detail()})` : ''}`);
    if (!from) this.onConnect?.();
  }
  close(): void { this.closed = true; this.active = undefined; for (const t of this.transports) t.stop(); }
  connected(): boolean { return this.active !== undefined; }
  /** The link in use and every link that is up. */
  links(): { via: LinkKind | undefined; detail: string | undefined; up: LinkKind[] } {
    return { via: this.active?.kind, detail: this.active?.detail(), up: this.transports.filter((t) => this.ready.has(t)).map((t) => t.kind) };
  }
  send(line: string): void { this.active?.send(line); }
  /** Every line from the board until the returned function is called; undefined when the link drops. */
  watch(fn: (line: string | undefined) => void): () => void {
    this.watchers.add(fn);
    return () => { this.watchers.delete(fn); this.choose(); };
  }
  async waitConnected(ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!this.active) {
      if (Date.now() > end) throw new Error(`Device not connected${this.problem ? `: ${this.problem}` : this.relayRefusal() ? `: ${this.relayRefusal()}` : ''}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  private relayRefusal(): string | undefined { return this.transports.map((t) => (t as RelayTransport).refused).find(Boolean); }
  /** Sends `send`, then lines until `done` returns a value, the device disconnects or the time is up. */
  exchange<T>(ms: number, done: (line: string) => T | undefined, send: string): Promise<T | undefined> {
    return new Promise((resolve) => {
      const finish = (value: T | undefined) => { clearTimeout(timer); this.listeners.delete(listener); resolve(value); this.choose(); };
      const listener = (line: string | undefined) => {
        if (line === undefined) { finish(undefined); return; }
        const value = done(line);
        if (value !== undefined) finish(value);
      };
      const timer = setTimeout(() => finish(undefined), ms);
      this.listeners.add(listener);
      if (send) this.send(send); // empty: only listen
    });
  }
  async pay(command: string, expected: { digest: string; recipient: string; sponsor: string }, onApproval: (kind: 'countdown' | 'hold') => void): Promise<DeviceResult> {
    let heartbeat: NodeJS.Timeout | undefined;
    let pending = false;
    const beat = () => { this.chainTime().then((time) => this.send(`link ${expected.digest} ${time}`), () => undefined); };
    const result = await this.exchange<DeviceResult>(80_000, (line) => {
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
    await this.exchange(3000, (line) => { this.log(line); return line.startsWith('BOOP_STATUS ') || line.startsWith('BOOP_ERROR ') ? true : undefined; },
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
      const values = await this.exchange(3000, (line) => (line.startsWith('BOOP_STATE ') ? Object.fromEntries(line.slice(11).split(' ').map((pair) => pair.split('=') as [string, string])) : undefined), 'state');
      if (!values) return undefined;
      await new Promise((resolve) => setTimeout(resolve, 200)); // Its agent lines follow.
      return { values, agents };
    } finally { this.listeners.delete(collect); }
  }
}

/**
 * For scripts: `supervisor` borrows the board from the running supervisor (USB
 * or Wi-Fi); a device path or `auto` opens USB directly (supervisor stopped).
 */
export function openDevice(port: string, chainTime: () => Promise<number> = () => Promise.reject(new Error('no chain time')), log?: (line: string) => void): DeviceLink {
  return new DeviceLink([port === 'supervisor' ? new RelayTransport() : new UsbTransport(port)], chainTime, log);
}
