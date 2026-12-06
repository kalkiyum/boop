// MCP server for one agent: lets an existing agent (e.g. Claude Code) buy paid
// services within its device-signed permission. The model sees no key and
// cannot set the payee or amount. `buy` takes a listed service; `buy_url` any
// x402 seller, where a payee outside the permission waits for the owner's hold
// on the board, which shows the full address.
// Usage: tsx scripts/agent-mcp.ts BUNDLE.json AGENT_ID
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PurchaseRefused } from '../packages/concordium/src/agent-client.js';
import { liveAgent } from '../packages/concordium/src/agent-runtime.js';

const [bundlePath, agentId] = process.argv.slice(2);
if (!bundlePath || !agentId) throw new Error('Usage: tsx scripts/agent-mcp.ts BUNDLE.json AGENT_ID');
const { agent, config } = await liveAgent(agentId, bundlePath);

const text = (value: unknown, isError = false) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2) }], isError,
});
async function guarded(run: () => Promise<unknown>) {
  try { return text(await run()); } catch (error) {
    if (error instanceof PurchaseRefused) return text({ refused: error.reason, refusedBy: error.by, detail: error.detail }, true);
    console.error(error); // Internal detail stays out of the model's context.
    return text({ error: 'internal_error' }, true);
  }
}
let busy: Promise<unknown> = Promise.resolve(); // One purchase at a time per wallet.

const server = new McpServer({ name: 'boop', version: '0.1.0' });
server.registerTool('permission_status', {
  description: 'Show this agent\'s device-signed spending permission: expiry, limits, spent so far and wallet balance (microCCD, testnet).',
}, () => guarded(() => agent.status()));
server.registerTool('list_services', { description: 'List paid services this agent may buy.' },
  () => guarded(async () => Object.entries(config.services).map(([id, s]) => ({ id, description: s.description, priceMicroCCD: s.priceMicroCCD }))));
server.registerTool('buy', {
  description: 'Buy one listed service with a real testnet CCD payment. Small prices are paid from this agent\'s own wallet; larger ones wait for the owner\'s hardware device, which may stop or decline them. Refused when outside the permission.',
  inputSchema: { service: z.enum(Object.keys(config.services) as [string, ...string[]]) },
}, ({ service }) => {
  const run = busy.then(() => guarded(() => agent.buy(config.services[service]!.url)));
  busy = run.catch(() => undefined);
  return run;
});
server.registerTool('buy_url', {
  description: 'Buy from any x402 seller URL with a real testnet CCD payment. If the seller\'s account is not in this agent\'s permission, the owner must approve it with a hold on the hardware device, which shows the full address; otherwise the usual limits apply. Refused when outside the permission.',
  inputSchema: { url: z.string().url().refine((u) => /^https?:\/\//.test(u), 'http(s) only') },
}, ({ url }) => {
  const run = busy.then(() => guarded(() => agent.buy(url)));
  busy = run.catch(() => undefined);
  return run;
});
await server.connect(new StdioServerTransport());
