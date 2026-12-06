// Publish the newest audit entry's hash on testnet: npm run audit:anchor
// Runs apart from the supervisor, which holds no key. Costs the publisher a fee.
import { anchorData, brokenEntry, type AuditAnchor, type AuditEntry } from '../packages/concordium/src/audit.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { publishCommitment } from '../packages/concordium/src/commitment.js';
import { loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { jsonStore } from '../packages/concordium/src/json-store.js';
import { BlockHash } from '@concordium/web-sdk';

const config = loadConfig();
const entries = jsonStore<AuditEntry[]>('.boop-state/audit.json', () => []).read();
const store = jsonStore<AuditAnchor[]>('.boop-state/audit-anchors.json', () => []);
const broken = brokenEntry(entries);
if (broken !== undefined) throw new Error(`Audit log is broken at entry ${broken}`);
const last = entries.at(-1);
if (!last) throw new Error('Nothing recorded yet');
if (store.read().some((a) => a.seq === last.seq)) { console.log(`Entry ${last.seq} is already anchored`); process.exit(0); }
const node = await connectTestnet();
const done = await publishCommitment(node, config.sponsor, readSignKey(config.sponsorKeyFile), anchorData(last.seq, last.hash));
const anchor: AuditAnchor = { seq: last.seq, hash: last.hash, transaction: done.transactionHash, block: done.blockHash,
  blockTime: (await node.getBlockInfo(BlockHash.fromHexString(done.blockHash))).blockSlotTime.toISOString() };
store.write([...store.read(), anchor]);
console.log(JSON.stringify(anchor, null, 2));
process.exit(0);
