// Check retained audit records against the chain, with no key and no supervisor:
//   npm run audit:verify                      local log
//   npm run audit:verify -- FILE.json         an exported log
//   npm run audit:verify -- --export FILE.json
import { readFileSync, writeFileSync } from 'node:fs';
import { anchoredThrough, brokenEntry, type AuditAnchor, type AuditEntry, type AuditFile } from '../packages/concordium/src/audit.js';
import { connectTestnet, transferOutcome } from '../packages/concordium/src/chain.js';
import { checkAnchor } from '../packages/concordium/src/commitment.js';
import { OWNER_ACCOUNT } from '../packages/concordium/src/bundle-file.js';
import { loadConfig } from '../packages/concordium/src/config.js';
import { jsonStore } from '../packages/concordium/src/json-store.js';

const args = process.argv.slice(2);
const out = args[0] === '--export' ? args[1] : undefined;
const local = (): AuditFile => ({ entries: jsonStore<AuditEntry[]>('.boop-state/audit.json', () => []).read(), anchors: jsonStore<AuditAnchor[]>('.boop-state/audit-anchors.json', () => []).read() });
const file = args[0] && !out ? JSON.parse(readFileSync(args[0], 'utf8')) as AuditFile : local();
const broken = brokenEntry(file.entries);
if (broken !== undefined) { console.error(`BROKEN at entry ${broken}`); process.exit(1); }
const node = await connectTestnet();
const config = loadConfig();
const through = await anchoredThrough(file, (anchor, data) => checkAnchor(node, config.sponsor, anchor.transaction, data));
// Each confirmed entry names a payment; the chain must show exactly that one.
const payments = [];
for (const e of file.entries.filter((x) => x.status === 'confirmed')) {
  const seen = await transferOutcome(node, e.transaction);
  payments.push({ seq: e.seq, transaction: e.transaction, onChain: seen.state === 'finalized' && seen.sender === OWNER_ACCOUNT && seen.recipient === e.payTo && seen.amount === e.amount && seen.memo === e.id });
}
const ok = payments.every((p) => p.onChain) && through > 0;
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), entries: file.entries.length, chainOfHashes: 'whole', anchoredThrough: through, unanchored: file.entries.length - through, payments, ok }, null, 2));
if (out) writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
process.exit(ok ? 0 : 1);
