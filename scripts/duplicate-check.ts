// Redeliver settled requests everywhere: npx tsx scripts/duplicate-check.ts BUNDLE.json AGENT
// The supervisor must return the first result, the seller the first delivery; the owner nonce must not move.
import { readFileSync } from 'node:fs';
import { AccountAddress } from '@concordium/web-sdk';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import type { PurchaseState } from '../packages/concordium/src/agent-client.js';
import { OWNER_ACCOUNT, presentFor, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { loadConfig } from '../packages/concordium/src/config.js';
import { signOwnerRequest, type OwnerRequest } from '../packages/concordium/src/supervisor.js';
import { readSignKey, agentConfig } from '../packages/concordium/src/config.js';
import { httpSupervisor } from '../packages/concordium/src/supervisor-http.js';

const [bundlePath, agentId] = process.argv.slice(2);
if (!bundlePath || !agentId) throw new Error('Usage: duplicate-check.ts BUNDLE.json AGENT');
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile;
const config = loadConfig();
const own = agentConfig(config, agentId);
const node = await connectTestnet();
const nonce = async () => (await node.getAccountInfo(AccountAddress.fromBase58(OWNER_ACCOUNT), (await node.getConsensusStatus()).lastFinalizedBlock)).accountNonce.value.toString();
const state = JSON.parse(readFileSync(`.boop-state/purchases-${agentId}.json`, 'utf8')) as PurchaseState;
const paid = state.records.filter((r) => r.status === 'settled' && r.ownerRequest && r.epoch === bundle.epoch);
const supervisor = httpSupervisor(config.supervisor);
const outcome = (p: Promise<{ status: string; transaction?: string }>) => p.then((r) => ({ status: r.status, transaction: r.transaction }), (e: Error) => ({ refused: e.message }));
const before = await nonce();
const results: unknown[] = [];
for (const record of paid) {
  const r = record.ownerRequest!;
  const again = await Promise.all([1, 2, 3].map(() => outcome(supervisor.request(r))));
  // Same request id, changed amount, properly signed by the agent.
  const changed: Omit<OwnerRequest, 'signature'> = { ...r, requirements: { ...r.requirements, amount: (BigInt(r.requirements.amount) - 1n).toString() } };
  const conflict = await outcome(supervisor.request(await signOwnerRequest(own.wallet, readSignKey(own.keyFile), changed)));
  const seller = await fetch(record.url, { headers: {
    'PAYMENT-SIGNATURE': encodePaymentSignatureHeader(record.payment),
    'BOOP-PERMISSION': Buffer.from(JSON.stringify(presentFor(bundle, agentId))).toString('base64'),
  } });
  const body = await seller.json() as { paidBy?: string; error?: string };
  results.push({ transaction: record.transaction, supervisorRepeats: again, changedAmount: conflict, sellerRepeat: { status: seller.status, paidBy: body.paidBy, error: body.error } });
}
await new Promise((resolve) => setTimeout(resolve, 15_000)); // Let anything wrongly submitted finalize.
const after = await nonce();
console.log(JSON.stringify({ at: new Date().toISOString(), epoch: bundle.epoch, ownerNonceBefore: before, ownerNonceAfter: after, unchanged: before === after, results }, null, 2));
process.exit(before === after ? 0 : 1);
