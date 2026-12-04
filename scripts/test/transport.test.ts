// The Wi-Fi link against a simulated board that follows the firmware protocol.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { connect, type Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { frameTag, WifiTransport, wifiProofs, type Transport } from '../transport.js';

const key = randomBytes(32);
let nextPort = 46000 + Math.floor(Math.random() * 1000);

/** A board: says hello, checks the host's proof, then sends and receives frames. */
async function board(port: number, boardKey = key) {
  const socket: Socket = connect(port, '127.0.0.1');
  const lines = createInterface({ input: socket });
  const queue: string[] = [];
  const waiters: ((line: string | undefined) => void)[] = [];
  lines.on('line', (line) => { const w = waiters.shift(); if (w) w(line); else queue.push(line); });
  socket.on('close', () => { for (const w of waiters.splice(0)) w(undefined); });
  const next = (ms = 1500) => new Promise<string | undefined>((resolve) => {
    if (queue.length) { resolve(queue.shift()); return; }
    const t = setTimeout(() => resolve('timeout'), ms);
    waiters.push((l) => { clearTimeout(t); resolve(l); });
  });
  await new Promise((resolve) => socket.on('connect', resolve));
  const nonce = randomBytes(16);
  socket.write(`BOOP_HELLO ${nonce.toString('hex')}\n`);
  const auth = await next();
  const match = /^AUTH ([0-9a-f]{32}) ([0-9a-f]{64})$/.exec(auth ?? '');
  assert.ok(match, `expected AUTH, got ${auth}`);
  const hostNonce = Buffer.from(match[1]!, 'hex');
  const proofs = wifiProofs(boardKey, nonce, hostNonce);
  const hostOk = proofs.host.toString('hex') === match[2];
  socket.write(`OK ${proofs.device.toString('hex')}\n`);
  let seq = 0n, recv = 0n;
  return {
    hostOk, socket,
    say: (payload: string, s = ++seq) => socket.write(`F ${s} ${payload} ${frameTag(proofs.session, 'D', s, payload)}\n`),
    raw: (line: string) => socket.write(`${line}\n`),
    /** Next command from the host, tag and sequence checked as the firmware does. */
    async hear(): Promise<string | undefined> {
      for (;;) {
        const line = await next();
        if (line === undefined || line === 'timeout') return line;
        const m = /^F (\d+) (.*) ([0-9a-f]{32})$/.exec(line);
        assert.ok(m, `bad frame ${line}`);
        assert.equal(BigInt(m[1]!), recv + 1n);
        assert.equal(m[3], frameTag(proofs.session, 'H', BigInt(m[1]!), m[2]!));
        recv += 1n;
        if (m[2] !== 'ping') return m[2];
      }
    },
  };
}

function host(port: number) {
  const events: string[] = [];
  const t = new WifiTransport(key, () => undefined, port);
  const waiters: (() => void)[] = [];
  const push = (e: string) => { events.push(e); for (const w of waiters.splice(0)) w(); };
  t.start({ open: () => push('open'), line: (_t: Transport, l) => push(`line ${l}`), closed: (_t: Transport, why) => push(`closed ${why}`) });
  const until = async (e: string) => {
    const end = Date.now() + 2000;
    while (!events.includes(e)) {
      if (Date.now() > end) throw new Error(`no ${e}; got ${events.join(', ')}`);
      await new Promise<void>((resolve) => { waiters.push(resolve); setTimeout(resolve, 50); });
    }
  };
  return { t, events, until };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

test('board and host prove the pairing key, then exchange authenticated lines', async () => {
  const port = nextPort++;
  const h = host(port);
  await settle();
  const b = await board(port);
  assert.ok(b.hostOk, 'host proof verifies on the board');
  await h.until('open');
  b.say('BOOP_PAYMENT_KEY abc');
  await h.until('line BOOP_PAYMENT_KEY abc');
  h.t.send('state');
  assert.equal(await b.hear(), 'state');
  assert.equal(h.t.detail(), '127.0.0.1');
  h.t.stop(); b.socket.destroy();
});

test('a board with another key is refused', async () => {
  const port = nextPort++;
  const h = host(port);
  await settle();
  const b = await board(port, randomBytes(32));
  assert.equal(b.hostOk, false, 'host proof fails on a board with another key');
  await new Promise((resolve) => b.socket.on('close', resolve));
  assert.ok(!h.events.includes('open'));
  h.t.stop();
});

test('a replayed, reordered or altered frame ends the link', async () => {
  for (const attack of ['replay', 'skip', 'alter', 'unframed'] as const) {
    const port = nextPort++;
    const h = host(port);
    await settle();
    const b = await board(port);
    await h.until('open');
    b.say('BOOP_A');
    await h.until('line BOOP_A');
    if (attack === 'replay') b.say('BOOP_A', 1n);
    if (attack === 'skip') b.say('BOOP_B', 5n);
    if (attack === 'alter') b.raw(`F 2 BOOP_PAYSIG x ${'0'.repeat(32)}`);
    if (attack === 'unframed') b.raw('pay 1 2 3');
    await h.until('closed wifi lost');
    assert.equal(h.events.filter((e) => e.startsWith('line ')).length, 1, attack);
    h.t.stop();
  }
});

test('a reconnecting board replaces the old connection and is announced again', async () => {
  const port = nextPort++;
  const h = host(port);
  await settle();
  const first = await board(port);
  await h.until('open');
  const second = await board(port);
  await h.until('closed board reconnected');
  assert.equal(h.events.filter((e) => e === 'open').length, 2);
  second.say('BOOP_NEW');
  await h.until('line BOOP_NEW');
  first.socket.destroy(); h.t.stop(); second.socket.destroy();
});

test('frame tag layout matches the firmware: HMAC(session, dir | u64 BE seq | line)[0..16]', () => {
  const session = Buffer.alloc(32, 7);
  const expected = createHmac('sha256', session).update(Buffer.concat([Buffer.from('D'), Buffer.from('0000000000000003', 'hex'), Buffer.from('BOOP_X')])).digest().subarray(0, 16).toString('hex');
  assert.equal(frameTag(session, 'D', 3n, 'BOOP_X'), expected);
});

test('Wi-Fi settings, with their password, are never sent over Wi-Fi', async () => {
  const port = nextPort++;
  const h = host(port);
  await settle();
  const b = await board(port);
  await h.until('open');
  h.t.send('wifi-set 6869 70617373776f7264 ' + '00'.repeat(32));
  h.t.send('state');
  assert.equal(await b.hear(), 'state');
  h.t.stop(); b.socket.destroy();
});

test('waitConnected waits for a link and gives up without one', async () => {
  const { DeviceLink } = await import('../device.js');
  const link = new DeviceLink([], async () => 0, () => undefined);
  const started = Date.now();
  await assert.rejects(link.waitConnected(300), /Device not connected/);
  assert.ok(Date.now() - started >= 280, 'returned before the time was up');
  link.close();
});
