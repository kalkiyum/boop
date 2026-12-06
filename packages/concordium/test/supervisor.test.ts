import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { test } from 'node:test';
import { AccountAddress, type AccountInfo } from '@concordium/web-sdk';
import type { PaymentRequirements } from '@x402/core/types';
import type { BundleFile } from '../src/bundle-file.js';
import type { TransferOutcome } from '../src/chain.js';
import { memoryStore } from '../src/json-store.js';
import { TESTNET_GENESIS } from '../src/network.js';
import { createSupervisor, signOwnerRequest, SupervisorRefused, type DeviceResult, type SupervisorState } from '../src/supervisor.js';
import { requestMemo } from '../src/x402-payment.js';

// The device here is a software stand-in; hardware behaviour is tested on the board.
const acc = (byte: number) => AccountAddress.fromBuffer(new Uint8Array(32).fill(byte).buffer);
const addr = (byte: number) => AccountAddress.toBase58(acc(byte));
const hexOf = (byte: number) => Buffer.alloc(32, byte).toString('hex');
const key = (seed: string) => createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed, 'hex')]), format: 'der', type: 'pkcs8' });
const pub = (seed: string) => createPublicKey(key(seed)).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const WALLET_KEY = '77'.repeat(32), DEVICE_KEY = '88'.repeat(32);
const OWNER = 0x11, SELLER = 0x33, SPONSOR = 0x44, WALLET = 0x55;
const NETWORK = `ccd:${TESTNET_GENESIS.slice(0, 32)}` as const;
const T0 = 1_800_000_000;
const bundle = {
  epoch: '4', expiresAt: String(T0 + 3600),
  agents: [{ agentId: 'researcher', wallet: hexOf(WALLET), perPaymentCap: '300000', payees: [{ address: hexOf(SELLER), label: 'API' }] }],
} as unknown as BundleFile;

function world() {
  const w = {
    now: T0, time: T0, nonce: 11n, noAccount: false, allFinal: true, online: true, next: [] as DeviceResult[], commands: [] as string[], reports: [] as string[],
    hold: undefined as Promise<void> | undefined, chain: new Map<string, TransferOutcome>(), store: memoryStore<SupervisorState>({ records: [] }),
  };
  const supervisor = createSupervisor({
    owner: addr(OWNER), deviceKeyIndex: 1, bundle: () => bundle, network: NETWORK, store: w.store, now: () => w.now,
    device: {
      connected: () => w.online,
      pay: async (command, expected, onApproval) => {
        w.commands.push(command);
        onApproval('countdown');
        await w.hold;
        const scripted = w.next.shift();
        return scripted ?? { state: 'approved', signature: sign(null, Buffer.from(expected.digest, 'hex'), key(DEVICE_KEY)).toString('hex') };
      },
      report: async (digest, result) => { w.reports.push(`${result}:${digest}`); },
    },
    verifySignature: (digest, signature) => sign(null, Buffer.from(digest, 'hex'), key(DEVICE_KEY)).toString('hex') === signature,
    chain: {
      account: async (hex) => { if (w.noAccount) throw new Error('account or block not found'); return ({
        accountAddress: AccountAddress.fromBuffer(Uint8Array.from(Buffer.from(hex, 'hex')).buffer), accountThreshold: 1,
        accountCredentials: { 0: { value: { contents: { credentialPublicKeys: { threshold: 1, keys: { 0: { schemeId: 'Ed25519', verifyKey: pub(WALLET_KEY) } } } } } } },
      }) as unknown as AccountInfo; },
      ownerNonce: async () => ({ next: w.nonce, allFinal: w.allFinal, finalized: w.nonce }),
      finalizedTime: async () => w.time, outcome: async (hash) => w.chain.get(hash) ?? { state: 'absent' },
    },
  });
  return { w, supervisor };
}
let serial = 0;
async function ask(over: Partial<PaymentRequirements> = {}, requestId = `request-${++serial}`, signKey = WALLET_KEY) {
  const requirements: PaymentRequirements = { scheme: 'exact', network: NETWORK, asset: 'CCD', amount: '100000', payTo: addr(SELLER), maxTimeoutSeconds: 180, extra: { feePayer: addr(SPONSOR), requestId }, ...over };
  return signOwnerRequest(addr(WALLET), signKey, { agentId: 'researcher', epoch: '4', requirements, resource: { url: 'http://x/y', description: '', mimeType: '' } });
}
const refused = (promise: Promise<unknown>, reason: string) => assert.rejects(promise, (e: unknown) => { assert.ok(e instanceof SupervisorRefused, String(e)); assert.equal(e.reason, reason); return true; });
const finalized = (id: string, over = {}): TransferOutcome => ({ state: 'finalized', sender: addr(OWNER), recipient: addr(SELLER), amount: '100000', memo: id, ...over });

test('approved payment is signed once; repeats return the same signed bytes', async () => {
  const { w, supervisor } = world();
  const r = await ask();
  const first = await supervisor.request(r);
  assert.equal(first.status, 'signed');
  assert.equal(first.approval, 'countdown');
  assert.equal(first.id, requestMemo(String(r.requirements.extra.requestId)).toString('hex'));
  assert.ok(w.commands[0]!.startsWith(`pay ${first.id} 4 researcher `));
  const tx = (first.payment!.payload as { signedTransaction: { payload: { memo: string }; signatures: unknown } }).signedTransaction;
  assert.equal(tx.payload.memo, `0020${first.id}`);
  assert.ok(JSON.stringify(tx.signatures).includes('"1"'));
  const [again, third] = await Promise.all([supervisor.request(r), supervisor.request(r)]);
  assert.deepEqual(again!.payment, first.payment);
  assert.deepEqual(third!.payment, first.payment);
  assert.equal(w.commands.length, 1);
  // Two deliveries at once also reach the device once.
  const other = world();
  const twice = await Promise.all([other.supervisor.request(r), other.supervisor.request(r)]);
  assert.deepEqual(twice[0], twice[1]);
  assert.equal(other.w.commands.length, 1);
});

test('a veto, decline, timeout or lost link is final for that request', async () => {
  for (const state of ['vetoed', 'declined', 'expired', 'aborted'] as const) {
    const { w, supervisor } = world();
    const r = await ask();
    w.next.push({ state });
    assert.equal((await supervisor.request(r)).status, state);
    assert.equal((await supervisor.request(r)).status, state);
    assert.equal(w.commands.length, 1);
  }
  const { w, supervisor } = world();
  w.next.push({ state: 'refused', reason: 'agent_budget' });
  const r = await supervisor.request(await ask());
  assert.equal(`${r.status}:${r.reason}`, 'refused:agent_budget');
});

test('unlisted payee goes to the device, marked new; never the owner or an agent wallet', async () => {
  const { w, supervisor } = world();
  const other = { agentId: 'helper', wallet: hexOf(0x56), perPaymentCap: '300000', payees: [{ address: hexOf(SELLER), label: 'API' }] };
  (bundle.agents as unknown[]).push(other);
  try {
    await refused(supervisor.request(await ask({ payTo: addr(0x56) })), 'payee_not_allowed');
    const shop = await supervisor.request(await ask({ payTo: addr(0x66), amount: '1000' }));
    assert.equal(shop.status, 'signed');
    assert.equal(shop.newPayee, true);
    assert.ok(w.commands[0]!.includes(` ${hexOf(0x66)} 1000 `));
    const listed = await supervisor.request(await ask());
    assert.equal(listed.newPayee, undefined);
    await refused(supervisor.request(await ask({ payTo: addr(0x66), amount: '300001' })), 'amount_over_cap');
  } finally { (bundle.agents as unknown[]).pop(); }
});

test('offline device: refused, never queued for later', async () => {
  const { w, supervisor } = world();
  w.online = false;
  const r = await ask();
  assert.equal((await supervisor.request(r)).reason, 'device_offline');
  w.online = true;
  await supervisor.recover();
  assert.equal((await supervisor.request(r)).status, 'refused');
  assert.equal(w.commands.length, 0);
});

test('rejects changed content, foreign signatures and out-of-scope offers before the device', async () => {
  const { w, supervisor } = world();
  const r = await ask({}, 'same');
  await supervisor.request(r);
  await refused(supervisor.request(await ask({ amount: '100001' }, 'same')), 'request_conflict');
  await refused(supervisor.request(await ask({}, undefined, '99'.repeat(32))), 'bad_agent_signature');
  await refused(supervisor.request({ ...await ask(), requirements: { ...r.requirements, amount: '1' } }), 'bad_agent_signature');
  await refused(supervisor.request(await ask({ payTo: addr(OWNER) })), 'payee_not_allowed');
  await refused(supervisor.request(await ask({ payTo: addr(WALLET) })), 'payee_not_allowed');
  await refused(supervisor.request(await ask({ amount: '300001' })), 'amount_over_cap');
  await refused(supervisor.request(await ask({ asset: 'EURR' })), 'unsupported_requirement');
  await refused(supervisor.request(await ask({ network: 'ccd:9dd9ca4d19e9393877d2c44b70f89acb' })), 'unsupported_requirement');
  await refused(supervisor.request({ ...r, epoch: '3' }), 'bad_agent_signature');
  w.now = T0 + 3500;
  await refused(supervisor.request(await ask()), 'expired');
  assert.equal(w.commands.length, 1);
});

test('connection lost mid-approval: the same command is asked again, not a new payment', async () => {
  const { w, supervisor } = world();
  w.next.push({ state: 'lost' });
  const r = await ask();
  assert.equal((await supervisor.request(r)).status, 'prepared');
  assert.equal((await supervisor.request(await ask())).reason, 'earlier_payment_unresolved');
  await supervisor.recover(); // the device had approved; its stored signature comes back
  assert.equal(supervisor.records()[0]!.status, 'signed');
  assert.equal(w.commands.length, 2);
  assert.equal(w.commands[0], w.commands[1]);
});

test('only the chain settles: wrong hash, unknown nonce use, expiry', async () => {
  const { w, supervisor } = world();
  const signed = await supervisor.request(await ask());
  await refused(supervisor.settlement(signed.id, 'ab'.repeat(32)), 'not_on_chain');
  w.chain.set('cd'.repeat(32), finalized('00'.repeat(32))); // another payment's memo
  assert.equal((await supervisor.settlement(signed.id, 'cd'.repeat(32))).status, 'signed');
  w.chain.set('ee'.repeat(32), { state: 'pending' });
  assert.equal((await supervisor.settlement(signed.id, 'ee'.repeat(32))).status, 'submitted');
  await supervisor.recover();
  w.nonce = 12n;
  w.chain.set('ee'.repeat(32), finalized(signed.id));
  await supervisor.recover();
  assert.equal(supervisor.records()[0]!.status, 'confirmed');

  // Nonce used but the agent has not named the transaction yet.
  const other = world();
  const second = await other.supervisor.request(await ask());
  other.w.nonce = 12n;
  await other.supervisor.recover();
  assert.equal(other.supervisor.records()[0]!.status, 'unknown');
  other.w.chain.set('ff'.repeat(32), finalized(second.id));
  assert.equal((await other.supervisor.settlement(second.id, 'ff'.repeat(32))).status, 'confirmed');
  assert.deepEqual(other.w.reports, [`paid:${second.digest}`]);

  // Never used: a finalized block past the expiry frees it, a clock does not.
  const late = world();
  await late.supervisor.request(await ask());
  late.w.now += 1000;
  await late.supervisor.recover();
  assert.equal(late.supervisor.records()[0]!.status, 'signed');
  late.w.time = late.supervisor.records()[0]!.expiry!;
  await late.supervisor.recover();
  assert.equal(late.supervisor.records()[0]!.status, 'signed');
  late.w.time++;
  await late.supervisor.recover();
  assert.equal(late.supervisor.records()[0]!.status, 'dropped');
  assert.equal((await late.supervisor.request(await ask())).status, 'signed'); // same nonce: the device asks for a hold
});

test('one device decision at a time; a second request is turned away, not queued', async () => {
  const { w, supervisor } = world();
  let release!: () => void;
  w.hold = new Promise((resolve) => { release = resolve; });
  const first = supervisor.request(await ask());
  await new Promise((resolve) => setTimeout(resolve, 20));
  await refused(supervisor.request(await ask()), 'busy');
  release();
  assert.equal((await first).status, 'signed');
  assert.equal(supervisor.records().length, 1);
});

test('a request from an agent whose wallet is not on chain is refused, not an error', async () => {
  const { w, supervisor } = world();
  w.noAccount = true;
  await refused(supervisor.request(await ask()), 'bad_agent_signature');
  assert.equal(w.commands.length, 0);
});
