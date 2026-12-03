// One purchase without a language model: npm run agent:buy -- BUNDLE.json AGENT [URL]
import { PurchaseRefused } from '../packages/concordium/src/agent-client.js';
import { liveAgent } from '../packages/concordium/src/agent-runtime.js';

const [bundlePath, agentId, url] = process.argv.slice(2);
if (!bundlePath || !agentId) throw new Error('Usage: npm run agent:buy -- BUNDLE.json AGENT_ID [URL]');
const { agent, config } = await liveAgent(agentId, bundlePath);
try {
  const bought = await agent.buy(url ?? config.service);
  console.log(JSON.stringify({ agentId, ...bought, explorer: `https://ccdexplorer.io/testnet/transaction/${bought.transaction}` }, null, 2));
  process.exit(0);
} catch (error) {
  if (!(error instanceof PurchaseRefused)) throw error;
  console.log(JSON.stringify({ agentId, refused: error.reason, by: error.by, detail: error.detail }, null, 2));
  process.exit(2);
}
