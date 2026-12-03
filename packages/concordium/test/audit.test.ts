import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anchorData, anchoredThrough, auditLog, brokenEntry, type AuditEntry } from '../src/audit.js';
import { memoryStore } from '../src/json-store.js';
import type { SupervisedRecord } from '../src/supervisor.js';

const record = (over: Partial<SupervisedRecord> = {}): SupervisedRecord => ({
  id: 'ab'.repeat(32), requestId: 'r', agentId: 'researcher', epoch: '4', amount: '100000', payTo: 'payee', status: 'prepared', createdAt: 1, updatedAt: 1, ...over,
});
function log() {
  const store = memoryStore<AuditEntry[]>([]);
  return { store, log: auditLog(store) };
}

test('entries are chained, repeats add nothing, and any change is found', () => {
  const { log: l } = log();
  l.append(record());
  l.append(record({ updatedAt: 2 }));
  l.append(record({ status: 'signed', updatedAt: 3 }));
  l.append(record({ status: 'confirmed', transaction: 'cd'.repeat(32), updatedAt: 4 }));
  const entries = l.entries();
  assert.equal(entries.length, 3);
  assert.equal(brokenEntry(entries), undefined);
  for (const field of ['amount', 'status', 'payTo', 'at', 'source', 'transaction'] as const) {
    const copy = structuredClone(entries);
    (copy[1] as unknown as Record<string, unknown>)[field] = field === 'at' ? 99 : 'x';
    assert.equal(brokenEntry(copy), 2, field);
  }
  assert.equal(brokenEntry([entries[0]!, entries[2]!]), 2); // removed entry
  assert.equal(brokenEntry([entries[1]!, entries[0]!]), 1);
});

test('the log refuses to grow on a broken chain', () => {
  const { store, log: l } = log();
  l.append(record());
  const broken = store.read();
  broken[0]!.amount = '1';
  store.write(broken);
  assert.throws(() => l.append(record({ status: 'signed' })), /broken/);
});

test('a missed change is added as recovered, once', () => {
  const { log: l } = log();
  l.append(record());
  l.recover([record({ status: 'vetoed' })], 50);
  l.recover([record({ status: 'vetoed' })], 60);
  assert.deepEqual(l.entries().map((e) => [e.status, e.source]), [['prepared', 'live'], ['vetoed', 'recovered']]);
});

test('only anchors that match the log and are on chain count', async () => {
  const { log: l } = log();
  l.append(record()); l.append(record({ status: 'signed' })); l.append(record({ status: 'confirmed' }));
  const entries = l.entries();
  const anchor = (seq: number, hash = entries[seq - 1]!.hash) => ({ seq, hash, transaction: 'ef'.repeat(32), block: '', blockTime: '' });
  const yes = async () => true, no = async () => false;
  assert.equal(await anchoredThrough({ entries, anchors: [] }, yes), 0);
  assert.equal(await anchoredThrough({ entries, anchors: [anchor(1), anchor(2)] }, yes), 2); // entry 3 is unanchored
  assert.equal(await anchoredThrough({ entries, anchors: [anchor(3)] }, no), 0);
  await assert.rejects(anchoredThrough({ entries, anchors: [anchor(2, 'aa'.repeat(32))] }, yes), /does not match/);
  await assert.rejects(anchoredThrough({ entries: entries.slice(0, 2), anchors: [anchor(3)] }, yes), /does not match/); // cut-off log
  const data = anchorData(3, entries[2]!.hash);
  assert.equal(data.length, 47);
  assert.equal(data.subarray(0, 7).toString(), 'BOOPA1|');
});
