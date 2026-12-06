// What the dashboard can start, the setup checklist, and the relay that lets
// those scripts borrow the board. The scripts run as their own processes with
// their own keys: the supervisor still holds none.
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { RELAY_SOCKET } from './transport.js';
import type { DeviceLink } from './device.js';

// --- Relay ------------------------------------------------------------------------

/**
 * One script at a time borrows the board through a Unix socket only this user
 * can open (browsers cannot reach it). While it is lent, the supervisor sends
 * nothing to the board itself. When the script goes, the board is told to
 * cancel whatever it asked.
 */
export function startRelay(device: DeviceLink, canLend: () => boolean, log: (line: string) => void): { lent: () => string | undefined; server: Server } {
  mkdirSync('.boop-state', { recursive: true });
  rmSync(RELAY_SOCKET, { force: true });
  let holder: Socket | undefined;
  let holderName: string | undefined;
  const server = createServer((socket) => {
    void (async () => {
      const end = Date.now() + 15_000;
      while (holder || !canLend() || !device.connected()) {
        if (socket.destroyed) return;
        if (Date.now() > end) { socket.end(`RELAY_BUSY ${holder ? 'lent' : device.connected() ? 'approval_in_progress' : 'device_offline'}\n`); return; }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      holder = socket;
      holderName = `script ${new Date().toISOString().slice(11, 19)}`;
      log('relay: board lent to a script');
      const stop = device.watch((line) => {
        if (line === undefined) { socket.end('RELAY_LOST\n'); return; }
        socket.write(`${line}\n`);
      });
      socket.write(`RELAY_READY ${device.links().via}\n`);
      createInterface({ input: socket }).on('line', (line) => {
        if (line.length <= 600 && /^[\x20-\x7e]*$/.test(line)) device.send(line);
      });
      socket.on('close', () => {
        stop();
        device.send('cancel'); // anything it left on the screen
        holder = undefined;
        holderName = undefined;
        log('relay: board returned');
      });
    })();
    socket.on('error', () => undefined);
  });
  server.listen(RELAY_SOCKET, () => chmodSync(RELAY_SOCKET, 0o600));
  return { lent: () => holderName, server };
}

// --- Jobs ---------------------------------------------------------------------------

export interface Job {
  id: number; action: string; label: string; startedAt: number; endedAt?: number;
  exitCode?: number | null; lines: string[]; result?: unknown;
}

/** One dashboard action at a time, run as a child script; its output is kept for the page. */
export class Jobs {
  current: Job | undefined;
  history: Job[] = [];
  private child: ChildProcess | undefined;
  private next = 1;
  constructor(private readonly onEnd: (job: Job) => void = () => undefined) {}
  running(): boolean { return this.current !== undefined && this.current.endedAt === undefined; }
  run(action: string, label: string, args: string[]): Job {
    if (this.running()) throw new Error('busy');
    const job: Job = { id: this.next++, action, label, startedAt: Date.now(), lines: [] };
    this.current = job;
    this.history = [job, ...this.history].slice(0, 12);
    const child = spawn('node_modules/.bin/tsx', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0' } });
    this.child = child;
    let stdout = '';
    const add = (line: string) => {
      job.lines.push(line.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 400));
      if (job.lines.length > 300) job.lines.splice(0, job.lines.length - 300);
    };
    createInterface({ input: child.stdout! }).on('line', (line) => { stdout += `${line}\n`; add(line); });
    createInterface({ input: child.stderr! }).on('line', add);
    child.on('error', (error) => add(`could not start: ${error.message}`));
    child.on('close', (code) => {
      job.exitCode = code;
      job.endedAt = Date.now();
      // Scripts end with one JSON value on stdout.
      const start = stdout.search(/^[[{]/m);
      if (start >= 0) { try { job.result = JSON.parse(stdout.slice(start)); } catch { /* not JSON */ } }
      this.child = undefined;
      this.onEnd(job);
    });
    return job;
  }
  stop(): void { this.child?.kill('SIGINT'); }
}

/**
 * A new daily permission one epoch above anything the board or host has seen,
 * from the newest policy in policies/. Written under .boop-state, not the repo.
 */
export function nextPolicy(seenEpoch: bigint): string {
  const templates = readdirSync('policies').map((name) => /^demo-epoch-(\d+)\.json$/.exec(name)).filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(b[1]) - Number(a[1]));
  if (!templates[0]) throw new Error('No policies/demo-epoch-N.json to start from');
  const policy = JSON.parse(readFileSync(`policies/${templates[0][0]}`, 'utf8')) as { epoch: number };
  const epoch = Number(seenEpoch) + 1;
  policy.epoch = epoch;
  mkdirSync('.boop-state/policies', { recursive: true });
  const out = `.boop-state/policies/epoch-${epoch}.json`;
  writeFileSync(out, `${JSON.stringify(policy, null, 2)}\n`);
  return out;
}

/** The highest-epoch bundle file in docs/evidence, or undefined. */
export function newestBundle(): { path: string; epoch: bigint } | undefined {
  if (!existsSync('docs/evidence')) return undefined;
  return readdirSync('docs/evidence').map((name) => /-bundle-epoch-(\d+)\.json$/.exec(name) && { path: `docs/evidence/${name}`, epoch: BigInt(/-bundle-epoch-(\d+)\.json$/.exec(name)![1]!) })
    .filter((b): b is { path: string; epoch: bigint } => !!b).sort((a, b) => (a.epoch < b.epoch ? 1 : -1))[0];
}

// --- Setup checklist -----------------------------------------------------------------

export type Check = { id: string; label: string; status: 'ok' | 'todo' | 'fail' | 'checking'; detail: string; action?: string };

/** Slow facts, refreshed in the background so the page never waits on the chain. */
export class Facts<T> {
  value: T | undefined;
  error: string | undefined;
  private at = 0;
  private busy = false;
  constructor(private readonly read: () => Promise<T>, private readonly everyMs: number) {}
  get(): T | undefined {
    if (!this.busy && Date.now() - this.at > this.everyMs) {
      this.busy = true;
      this.read().then((v) => { this.value = v; this.error = undefined; }, (e: unknown) => { this.error = e instanceof Error ? e.message : String(e); })
        .finally(() => { this.at = Date.now(); this.busy = false; });
    }
    return this.value;
  }
  refresh(): void { this.at = 0; }
}
