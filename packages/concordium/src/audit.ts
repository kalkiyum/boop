import { createHash } from 'node:crypto';
import type { Store } from './json-store.js';
import type { SupervisedRecord } from './supervisor.js';

// Every recorded state change becomes one hash-chained entry. Publishing the
// newest hash on chain (RegisterData) fixes that entry and all before it. This
// proves what this supervisor retained and when at the latest; it cannot prove
// that nothing was left out before it was written.

export interface AuditEntry {
  seq: number;
  prev: string;
  at: number; // host time
  /** live: written with the change. recovered: written later from a stored record. */
  source: 'live' | 'recovered';
  id: string;
  agentId: string;
  epoch: string;
  amount: string;
  payTo: string;
  status: string;
  approval: string;
  reason: string;
  digest: string;
  transaction: string;
  hash: string;
}
export interface AuditAnchor { seq: number; hash: string; transaction: string; block: string; blockTime: string }
export interface AuditFile { entries: AuditEntry[]; anchors: AuditAnchor[] }
export const emptyAudit = (): AuditFile => ({ entries: [], anchors: [] });

const GENESIS = '0'.repeat(64);
const ANCHOR_TAG = 'BOOPA1|';

/** Fixed field order; JSON strings cannot run into each other. */
export function entryHash(e: Omit<AuditEntry, 'hash'>): string {
  return createHash('sha256').update(JSON.stringify(['boop:audit:v1', e.seq, e.prev, e.at, e.source, e.id, e.agentId, e.epoch, e.amount,
    e.payTo, e.status, e.approval, e.reason, e.digest, e.transaction])).digest('hex');
}

/** "BOOPA1|" + entry number (u64) + entry hash: 47 bytes. */
export function anchorData(seq: number, hash: string): Buffer {
  if (!Number.isSafeInteger(seq) || seq < 1 || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid anchor');
  const number = Buffer.alloc(8);
  number.writeBigUInt64BE(BigInt(seq));
  return Buffer.concat([Buffer.from(ANCHOR_TAG, 'ascii'), number, Buffer.from(hash, 'hex')]);
}

/** Number of the first broken entry, or undefined when the chain is whole. */
export function brokenEntry(entries: AuditEntry[]): number | undefined {
  let prev = GENESIS;
  for (const [i, entry] of entries.entries()) {
    if (entry.seq !== i + 1 || entry.prev !== prev || entry.hash !== entryHash(entry)) return i + 1;
    prev = entry.hash;
  }
  return undefined;
}

/** Highest entry fixed by an anchor that `onChain` accepts and that matches this log. */
export async function anchoredThrough(file: AuditFile, onChain: (anchor: AuditAnchor, data: Buffer) => Promise<boolean>): Promise<number> {
  let through = 0;
  for (const anchor of file.anchors) {
    const entry = file.entries[anchor.seq - 1];
    if (!entry || entry.hash !== anchor.hash) throw new Error(`Anchor ${anchor.seq} does not match the log`);
    if (anchor.seq > through && await onChain(anchor, anchorData(anchor.seq, anchor.hash))) through = anchor.seq;
  }
  return through;
}

const outcome = (r: SupervisedRecord) => ({
  id: r.id, agentId: r.agentId, epoch: r.epoch, amount: r.amount, payTo: r.payTo, status: r.status as string,
  approval: r.approval ?? '', reason: r.reason ?? '', digest: r.digest ?? '', transaction: r.transaction ?? '',
});

/** One process appends (the supervisor). `anchors` has its own file so the anchoring tool never rewrites entries. */
export function auditLog(entriesStore: Store<AuditEntry[]>) {
  function append(record: SupervisedRecord, source: AuditEntry['source'], at: number): void {
    const entries = entriesStore.read();
    if (brokenEntry(entries) !== undefined) throw new Error('Audit log is broken; not appending');
    const state = outcome(record);
    const last = [...entries].reverse().find((e) => e.id === record.id);
    if (last && (Object.keys(state) as (keyof typeof state)[]).every((k) => last[k] === state[k])) return; // Nothing new.
    const entry = { seq: entries.length + 1, prev: entries.at(-1)?.hash ?? GENESIS, at, source, ...state };
    entries.push({ ...entry, hash: entryHash(entry) });
    entriesStore.write(entries);
  }
  return {
    append: (record: SupervisedRecord) => append(record, 'live', record.updatedAt),
    /** A change stored just before a crash, or before this log existed. */
    recover: (records: SupervisedRecord[], now: number) => { for (const r of records) append(r, 'recovered', now); },
    entries: () => entriesStore.read(),
  };
}
