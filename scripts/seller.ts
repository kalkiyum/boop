// Paid data service: npm run seller. Holds only the fee sponsor's key.
// npm run seller -- --shop ADDRESS: the same services on port 4030, paid to ADDRESS,
// a shop the agents were never told about (for the new-payee approval on the board).
import { createServer } from 'node:http';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { liveSeller } from '../packages/concordium/src/live-seller.js';

const loaded = loadConfig();
const shopAt = process.argv.indexOf('--shop');
const shop = shopAt >= 0 ? process.argv[shopAt + 1] : undefined;
if (shopAt >= 0 && !shop) throw new Error('Usage: npm run seller -- --shop ACCOUNT_ADDRESS');
const config = shop ? {
  ...loaded, payTo: shop,
  services: Object.fromEntries(Object.entries(loaded.services).map(([id, s]) => {
    const url = new URL(s.url); url.port = '4030';
    return [id, { ...s, url: url.toString() }];
  })),
} : loaded;
const node = await connectTestnet();
// The products sold: live, finalized views of the testnet.
const products: Record<string, () => Promise<Record<string, unknown>>> = {
  'testnet-report': async () => {
    const status = await node.getConsensusStatus();
    const params = await node.getBlockChainParameters(status.lastFinalizedBlock);
    return {
      report: 'Concordium testnet status',
      finalizedHeight: status.lastFinalizedBlockHeight.toString(), finalizedBlock: status.lastFinalizedBlock.toString(),
      microCCDPerEuro: `${params.microGTUPerEuro.numerator}/${params.microGTUPerEuro.denominator}`,
    };
  },
  'chain-parameters': async () => ({ report: 'Chain parameters', parameters: await node.getBlockChainParameters((await node.getConsensusStatus()).lastFinalizedBlock) }),
  'validator-list': async () => {
    const block = (await node.getConsensusStatus()).lastFinalizedBlock;
    const election = await node.getElectionInfo(block);
    return { report: 'Validators', validators: election.bakerElectionInfo.slice(0, 50).map((b) => ({ id: b.baker, account: b.account, lotteryPower: b.lotteryPower })) };
  },
};
const handlers = new Map<string, Awaited<ReturnType<typeof liveSeller>>>();
for (const [id, service] of Object.entries(config.services)) {
  const product = products[id];
  if (!product) throw new Error(`No product for service ${id}`);
  handlers.set(new URL(service.url).pathname, await liveSeller(config, readSignKey(config.sponsorKeyFile), service,
    async (agentId, transaction) => JSON.parse(JSON.stringify({ ...(await product()), preparedFor: agentId, paidBy: transaction, generatedAt: new Date().toISOString() },
      (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))) as unknown,
    (entry) => { console.log(JSON.stringify({ at: new Date().toISOString(), service: id, ...entry })); },
    shop ? '.boop-state/seller-shop.json' : undefined));
}
const url = new URL(Object.values(config.services)[0]!.url);
createServer((req, res) => {
  const handle = handlers.get(req.url ?? '');
  if (!handle) { res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not_found"}'); return; }
  handle(req, res).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error); // Detail stays on the seller.
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"internal"}');
  });
}).listen(Number(url.port), url.hostname, () => console.log(`${shop ? `Shop paid to ${shop}` : 'Boop paid services'} on ${url.origin}: ${[...handlers.keys()].join(' ')}`));
