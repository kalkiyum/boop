// Paid data service: npm run seller. Holds only the fee sponsor's key.
import { createServer } from 'node:http';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { liveSeller } from '../packages/concordium/src/live-seller.js';

const config = loadConfig();
const node = await connectTestnet();
// The product sold: a live, finalized view of the testnet.
async function report(agentId: string, transaction: string) {
  const status = await node.getConsensusStatus();
  const params = await node.getBlockChainParameters(status.lastFinalizedBlock);
  return {
    report: 'Concordium testnet status', preparedFor: agentId, paidBy: transaction,
    finalizedHeight: status.lastFinalizedBlockHeight.toString(), finalizedBlock: status.lastFinalizedBlock.toString(),
    microCCDPerEuro: `${params.microGTUPerEuro.numerator}/${params.microGTUPerEuro.denominator}`,
    generatedAt: new Date().toISOString(),
  };
}
const handle = await liveSeller(config, readSignKey(config.sponsorKeyFile), report, (entry) => {
  console.log(JSON.stringify({ at: new Date().toISOString(), ...entry }));
});
const url = new URL(config.service);
createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error); // Detail stays on the seller.
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"internal"}');
  });
}).listen(Number(url.port), url.hostname, () => console.log(`Boop paid service on ${url.href}`));
