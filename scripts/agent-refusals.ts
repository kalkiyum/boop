// Live refusal evidence, no payment can settle: npx tsx scripts/agent-refusals.ts BUNDLE.json AGENT
// 1. A hostile seller asks the honest agent for a wrong payee or amount: the agent refuses before signing.
// 2. A hostile agent skips its own checks and signs anyway: the running seller (npm run seller) refuses.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import { decodePaymentRequiredHeader, encodePaymentRequiredHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import type { PaymentRequired } from '@x402/core/types';
import { PurchaseRefused } from '../packages/concordium/src/agent-client.js';
import { liveAgent } from '../packages/concordium/src/agent-runtime.js';
import { OWNER_ACCOUNT, presentFor, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { agentConfig, loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { buildRequestTransfer, toJsonSafe } from '../packages/concordium/src/x402-payment.js';

const [bundlePath, agentId] = process.argv.slice(2);
if (!bundlePath || !agentId) throw new Error('Usage: npx tsx scripts/agent-refusals.ts BUNDLE.json AGENT_ID');
const config = loadConfig();
const service = config.services['testnet-report']!.url;
const own = agentConfig(config, agentId);
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile;
const node = await connectTestnet();
const wallet = AccountAddress.fromBase58(own.wallet);
const account = async () => {
  const info = await node.getAccountInfo(wallet, (await node.getConsensusStatus()).lastFinalizedBlock);
  return { nonce: info.accountNonce.value.toString(), balance: info.accountAvailableBalance.microCcdAmount.toString() };
};
const offer = async () => {
  const header = (await fetch(service)).headers.get('payment-required');
  if (!header) throw new Error('Start the seller first: npm run seller');
  return decodePaymentRequiredHeader(header) as PaymentRequired;
};
const before = await account();
const results: Record<string, unknown>[] = [];
const overCap = (BigInt(bundle.agents.find((a) => a.agentId === agentId)!.autoCap) + 1n).toString();

const { agent } = await liveAgent(agentId, bundlePath);
for (const [name, change] of [['other payee', { payTo: OWNER_ACCOUNT }], ['price above cap', { amount: overCap }]] as const) {
  const required = await offer();
  required.accepts = required.accepts.map((r) => ({ ...r, ...change }));
  let paid = 0;
  const hostile = createServer((req, res) => {
    if (req.headers['payment-signature']) paid++;
    res.writeHead(402, { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader(required) }).end();
  });
  await new Promise<void>((resolve) => hostile.listen(0, '127.0.0.1', () => resolve()));
  let outcome = 'PAID';
  try { await agent.buy(`http://127.0.0.1:${(hostile.address() as AddressInfo).port}/report`); } catch (error) {
    if (!(error instanceof PurchaseRefused)) throw error;
    outcome = `${error.by}: ${error.reason}`;
  }
  hostile.close();
  results.push({ case: `hostile seller, ${name}`, outcome, signedPaymentsReceived: paid });
}

const permission = presentFor(bundle, agentId);
const flipped = Buffer.from(permission.leaf, 'hex');
flipped[flipped.length - 1]! ^= 1;
const cases: [string, { payTo?: string; amount?: string }, unknown][] = [
  ['other payee', { payTo: OWNER_ACCOUNT }, permission],
  ['amount above cap', { amount: overCap }, permission],
  ['modified leaf', {}, { ...permission, leaf: flipped.toString('hex') }],
  ['no permission', {}, undefined],
  ['permission unchanged', {}, Date.now() / 1000 < Number(bundle.expiresAt) ? undefined : permission], // sent only once expired: it would otherwise settle
];
for (const [name, change, shown] of cases) {
  if (name === 'permission unchanged' && !shown) continue;
  const required = await offer();
  const requirements = required.accepts[0]!;
  const now = Math.floor(Date.now() / 1000);
  const signable = buildRequestTransfer({
    requirements: { ...requirements, ...change }, sender: own.wallet, nonce: BigInt(before.nonce), expiry: now + 120, requestId: String(requirements.extra.requestId),
  });
  const signed = await Transaction.sign(signable, buildBasicAccountSigner(readSignKey(own.keyFile)));
  const response = await fetch(service, {
    headers: {
      'PAYMENT-SIGNATURE': encodePaymentSignatureHeader({
        x402Version: 2, resource: required.resource!, accepted: requirements,
        payload: { signedTransaction: toJsonSafe(Transaction.toJSON(signed)) as Record<string, unknown> },
      }),
      ...(shown ? { 'BOOP-PERMISSION': Buffer.from(JSON.stringify(shown)).toString('base64') } : {}),
    },
  });
  results.push({ case: `hostile agent, ${name}`, status: response.status, outcome: ((await response.json()) as { error?: string }).error ?? 'DELIVERED' });
}
const after = await account();
console.log(JSON.stringify({ at: new Date().toISOString(), epoch: bundle.epoch, expiresAt: bundle.expiresAt, expired: Date.now() / 1000 >= Number(bundle.expiresAt), before, after, unchanged: before.nonce === after.nonce && before.balance === after.balance, results }, null, 2));
process.exit(0);
