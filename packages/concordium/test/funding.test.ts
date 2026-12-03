import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TransferOutcome } from '../src/chain.js';
import { openRecord, planTopUp, reconcile, type FundingRecord, type FundingState } from '../src/funding.js';
import { memoryStore } from '../src/json-store.js';

test('top-up fills to the cap and never adds a full allowance blindly', () => {
  const cap = 200_000n;
  assert.equal(planTopUp({ walletCap: cap, balance: 0n, pendingIn: 0n }), 200_000n);
  assert.equal(planTopUp({ walletCap: cap, balance: 150_000n, pendingIn: 0n }), 50_000n);
  assert.equal(planTopUp({ walletCap: cap, balance: 200_000n, pendingIn: 0n }), 0n);
  assert.equal(planTopUp({ walletCap: cap, balance: 999_000n, pendingIn: 0n }), 0n);
  assert.equal(planTopUp({ walletCap: cap, balance: 50_000n, pendingIn: 100_000n }), 50_000n);
  assert.equal(planTopUp({ walletCap: cap, balance: 50_000n, pendingIn: 150_000n }), 0n);
  assert.equal(planTopUp({ walletCap: cap, balance: 150_000n, pendingIn: 0n, feeHeadroom: 10_000n }), 60_000n);
  assert.equal(planTopUp({ walletCap: cap, balance: 0n, pendingIn: 0n, feeHeadroom: 10_000n }), 200_000n); // device per-top-up bound
});

const base: FundingRecord = { id: '3:researcher:1', agentId: 'researcher', epoch: '3', wallet: 'W', amount: '200000', nonce: '7', expiry: 1000, digest: 'd', status: 'signed', transaction: 'aa' };
function run(record: FundingRecord, outcome: TransferOutcome, time: number) {
  const store = memoryStore<FundingState>({ records: [record] });
  const submitted: string[] = [];
  return reconcile(store, 'researcher', {
    outcome: async () => outcome, finalizedTime: async () => time, submit: async (r) => { submitted.push(r.id); },
  }).then((result) => ({ result, status: store.read().records[0]!.status, submitted, open: openRecord(store.read(), 'researcher') !== undefined }));
}

test('an unfinished top-up blocks new ones until the chain settles it', async () => {
  const paid: TransferOutcome = { state: 'finalized', sender: 'O', recipient: 'W', amount: '200000' };
  assert.deepEqual(await run(base, paid, 900), { result: 'clear', status: 'finalized', submitted: [], open: false });
  assert.equal((await run(base, { ...paid, recipient: 'X' }, 900)).status, 'failed');
  assert.deepEqual(await run(base, { state: 'pending' }, 2000), { result: 'pending', status: 'signed', submitted: [], open: true });
  // Absent before expiry: the identical transaction is sent again, not a new one.
  assert.deepEqual(await run(base, { state: 'absent' }, 900), { result: 'pending', status: 'signed', submitted: ['3:researcher:1'], open: true });
  // Absent at the expiry itself is not proof; a finalized block after it is.
  assert.equal((await run(base, { state: 'absent' }, 1000)).result, 'pending');
  assert.deepEqual(await run(base, { state: 'absent' }, 1001), { result: 'clear', status: 'expired', submitted: [], open: false });
  const { transaction: _tx, ...lost } = { ...base, status: 'prepared' as const };
  assert.equal((await run(lost, { state: 'absent' }, 900)).result, 'pending');
  assert.equal((await run(lost, { state: 'absent' }, 1001)).status, 'expired');
});

test('node outage leaves the top-up open', async () => {
  const store = memoryStore<FundingState>({ records: [base] });
  await assert.rejects(reconcile(store, 'researcher', {
    outcome: async () => { throw new Error('unavailable'); }, finalizedTime: async () => 5000, submit: async () => undefined,
  }));
  assert.equal(store.read().records[0]!.status, 'signed');
});
