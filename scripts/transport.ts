// Ways the host reaches the board. None carries key material that can move funds.
//   usb    the serial bridge, as before
//   wifi   the board joins the owner's Wi-Fi and connects to this host; both
//          prove they hold the pairing key, then every line is authenticated
//   relay  a local socket into the running supervisor, so scripts can borrow
//          the board it holds; a web page cannot open it
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { homedir, networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline';

export type LinkKind = 'usb' | 'wifi' | 'relay';
export interface TransportEvents {
  open(t: Transport): void;
  line(t: Transport, line: string): void;
  closed(t: Transport, why?: string): void;
}
export interface Transport {
  readonly kind: LinkKind;
  start(events: TransportEvents): void;
  send(line: string): void;
  stop(): void;
  /** Where it is connected, for people. */
  detail(): string | undefined;
}

export const RELAY_SOCKET = '.boop-state/device.sock';
export const WIFI_KEY_FILE = `${homedir()}/boop-secrets/wifi-pair.key`;
export const WIFI_PORT = 4022;
export const BEACON_PORT = 4023;

/** The first USB serial device that looks like the board, or undefined. */
export function findUsbPort(): string | undefined {
  try {
    return readdirSync('/dev').filter((name) => /^cu\.usbmodem/.test(name)).sort().map((name) => `/dev/${name}`)[0];
  } catch { return undefined; }
}

export class UsbTransport implements Transport {
  readonly kind = 'usb' as const;
  private child: ChildProcessWithoutNullStreams | undefined;
  private stopped = false;
  private current: string | undefined;
  private open = false;
  /** `port` is a device path, or 'auto' for the first /dev/cu.usbmodem*. */
  constructor(private readonly port: string) {}
  start(events: TransportEvents): void {
    if (this.stopped) return;
    const retry = () => { if (!this.stopped) setTimeout(() => this.start(events), 2000).unref(); };
    const path = this.port === 'auto' ? findUsbPort() : this.port;
    if (!path || !existsSync(path)) { retry(); return; }
    this.current = path;
    const child = spawn('.venv/bin/python', ['scripts/serial-bridge.py', path], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    child.stdin.on('error', () => undefined);
    child.stderr.resume(); // Python trace on unplug; the close event says enough.
    child.on('error', () => undefined);
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line === 'BRIDGE_READY') { this.open = true; events.open(this); return; }
      if (this.open) events.line(this, line);
    });
    child.on('close', () => {
      const was = this.open;
      this.open = false;
      this.child = undefined;
      if (was) events.closed(this, 'unplugged');
      retry();
    });
  }
  send(line: string): void { if (this.open) this.child?.stdin.write(`${line}\n`); }
  stop(): void { this.stopped = true; this.child?.kill(); }
  detail(): string | undefined { return this.open ? this.current : undefined; }
}

// --- Wi-Fi --------------------------------------------------------------------

const hmac = (key: Buffer, ...parts: (string | Buffer)[]) => {
  const h = createHmac('sha256', key);
  for (const part of parts) h.update(part);
  return h.digest();
};
/** Tag over direction, sequence number and line: first 16 bytes, as hex. */
export function frameTag(session: Buffer, direction: 'D' | 'H', seq: bigint, payload: string): string {
  const header = Buffer.alloc(9);
  header.write(direction, 0, 'ascii');
  header.writeBigUInt64BE(seq, 1);
  return hmac(session, header, payload).subarray(0, 16).toString('hex');
}
export const wifiProofs = (key: Buffer, device: Buffer, host: Buffer) => ({
  host: hmac(key, 'boop:wifi:host', device, host),
  device: hmac(key, 'boop:wifi:device', device, host),
  session: hmac(key, 'boop:wifi:session', device, host),
});
const sameHex = (a: string, b: Buffer) => /^[0-9a-f]+$/.test(a) && a.length === b.length * 2 && timingSafeEqual(Buffer.from(a, 'hex'), b);

export function readWifiKey(path = WIFI_KEY_FILE): Buffer | undefined {
  if (!existsSync(path)) return undefined;
  const hex = readFileSync(path, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`${path} is not a 32-byte hex key`);
  return Buffer.from(hex, 'hex');
}

/** This machine's IPv4 addresses and their networks' broadcast addresses. */
function networks(): { ip: string; broadcast: string }[] {
  const out: { ip: string; broadcast: string }[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const nic of list ?? []) {
      if (nic.family !== 'IPv4' || nic.internal) continue;
      const ip = nic.address.split('.').map(Number), mask = nic.netmask.split('.').map(Number);
      out.push({ ip: nic.address, broadcast: ip.map((part, i) => (part & mask[i]!) | (~mask[i]! & 255)).join('.') });
    }
  }
  return out;
}
/** Beacon text: signed with the pairing key and naming the address it is sent from. */
export const beaconText = (key: Buffer, port: number, ip: string) =>
  `BOOP_HOST ${port} ${ip} ${hmac(key, 'boop:wifi:beacon', `${port} ${ip}`).subarray(0, 16).toString('hex')}`;

/**
 * Accepts the board over Wi-Fi. It announces this host with a UDP beacon; the
 * board connects out. The handshake is challenge-response on the pairing key,
 * the board's nonce first; afterwards each line carries a sequence number and
 * a tag, so a stranger on the network can neither speak nor replay. Lines are
 * not encrypted: payment details end up public on chain anyway.
 */
export class WifiTransport implements Transport {
  readonly kind = 'wifi' as const;
  private server: Server | undefined;
  private beacon: UdpSocket | undefined;
  private timers: NodeJS.Timeout[] = [];
  private socket: Socket | undefined;
  private session: Buffer | undefined;
  private sendSeq = 0n;
  private peer: string | undefined;
  private lastRx = 0;
  constructor(private readonly key: Buffer, private readonly log: (line: string) => void = () => undefined, private readonly port = WIFI_PORT) {}

  start(events: TransportEvents): void {
    this.server = createServer((socket) => this.accept(socket, events));
    this.server.on('error', (error) => this.log(`wifi server: ${error.message}`));
    this.server.listen(this.port, '0.0.0.0');
    const beacon = createSocket({ type: 'udp4', reuseAddr: true });
    this.beacon = beacon;
    beacon.on('error', () => undefined);
    beacon.bind(() => {
      beacon.setBroadcast(true);
      // One beacon per network, naming this machine's address on it; the board
      // accepts it only from that address.
      const announce = () => {
        for (const { ip, broadcast } of networks()) beacon.send(Buffer.from(beaconText(this.key, this.port, ip)), BEACON_PORT, broadcast, () => undefined);
      };
      announce();
      this.timers.push(setInterval(announce, 1500));
    });
    // A board that lost power leaves its socket open: ping, and drop the silent.
    this.timers.push(setInterval(() => {
      if (!this.session) return;
      if (Date.now() - this.lastRx > 6000) { this.socket?.destroy(); return; }
      this.send('ping');
    }, 2000));
    for (const timer of this.timers) timer.unref();
  }

  private accept(socket: Socket, events: TransportEvents): void {
    socket.setNoDelay(true);
    let stage: 'hello' | 'ok' | 'ready' = 'hello';
    let deviceNonce = Buffer.alloc(0), hostNonce = Buffer.alloc(0);
    let session: Buffer | undefined;
    let recvSeq = 0n;
    let buffered = '';
    const where = `${socket.remoteAddress?.replace(/^::ffff:/, '')}`;
    const fail = (why: string) => { this.log(`wifi ${where}: ${why}`); socket.destroy(); };
    const timer = setTimeout(() => { if (stage !== 'ready') fail('handshake timeout'); }, 4000);
    socket.on('data', (chunk) => {
      buffered += chunk.toString('latin1');
      if (buffered.length > 4096) { fail('line too long'); return; }
      let newline: number;
      while ((newline = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, newline).replace(/\r$/, '');
        buffered = buffered.slice(newline + 1);
        if (socket.destroyed) return;
        if (stage === 'hello') {
          const match = /^BOOP_HELLO ([0-9a-f]{32})$/.exec(line);
          if (!match) { fail('not a Boop board'); return; }
          deviceNonce = Buffer.from(match[1]!, 'hex');
          hostNonce = randomBytes(16);
          socket.write(`AUTH ${hostNonce.toString('hex')} ${wifiProofs(this.key, deviceNonce, hostNonce).host.toString('hex')}\n`);
          stage = 'ok';
        } else if (stage === 'ok') {
          const proofs = wifiProofs(this.key, deviceNonce, hostNonce);
          const match = /^OK ([0-9a-f]{64})$/.exec(line);
          if (!match || !sameHex(match[1]!, proofs.device)) { fail('wrong pairing key'); return; }
          clearTimeout(timer);
          session = proofs.session;
          stage = 'ready';
          // The board reconnected: the newer connection wins.
          const old = this.socket;
          this.socket = socket;
          this.session = session;
          this.sendSeq = 0n;
          this.peer = where;
          this.lastRx = Date.now();
          if (old) { old.destroy(); events.closed(this, 'board reconnected'); } // re-verified below like a new board
          events.open(this);
        } else {
          const match = /^F (\d{1,20}) (.*) ([0-9a-f]{32})$/.exec(line);
          if (!match || BigInt(match[1]!) !== recvSeq + 1n || match[3] !== frameTag(session!, 'D', BigInt(match[1]!), match[2]!)) { fail('bad frame'); return; }
          recvSeq += 1n;
          this.lastRx = Date.now();
          if (match[2] === 'BOOP_PONG') continue;
          if (this.socket === socket) events.line(this, match[2]!);
        }
      }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => {
      clearTimeout(timer);
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.session = undefined;
      this.peer = undefined;
      events.closed(this, 'wifi lost');
    });
  }

  send(line: string): void {
    // Wi-Fi settings (with the password) go only over USB; the board refuses them here anyway.
    if (!this.socket || !this.session || line.startsWith('wifi-')) return;
    this.sendSeq += 1n;
    this.socket.write(`F ${this.sendSeq} ${line} ${frameTag(this.session, 'H', this.sendSeq, line)}\n`);
  }
  stop(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.socket?.destroy();
    this.server?.close();
    this.beacon?.close();
  }
  detail(): string | undefined { return this.peer; }
}

// --- Relay ----------------------------------------------------------------------

/** A script borrowing the board from the running supervisor. */
export class RelayTransport implements Transport {
  readonly kind = 'relay' as const;
  private socket: Socket | undefined;
  private via: string | undefined;
  refused: string | undefined;
  constructor(private readonly path = RELAY_SOCKET) {}
  start(events: TransportEvents): void {
    if (!existsSync(this.path)) { this.refused = 'supervisor_not_running'; return; }
    const socket = connect(this.path);
    this.socket = socket;
    let open = false;
    socket.on('error', () => undefined);
    createInterface({ input: socket }).on('line', (line) => {
      if (!open) {
        if (line.startsWith('RELAY_READY ')) { open = true; this.via = line.slice(12); events.open(this); }
        else if (line.startsWith('RELAY_BUSY')) { this.refused = line.slice(11) || 'busy'; socket.end(); }
        return;
      }
      events.line(this, line);
    });
    socket.on('close', () => { if (open) events.closed(this, 'supervisor ended the loan'); open = false; });
  }
  send(line: string): void { this.socket?.write(`${line}\n`); }
  stop(): void { this.socket?.end(); }
  detail(): string | undefined { return this.via && `via supervisor (${this.via})`; }
}
