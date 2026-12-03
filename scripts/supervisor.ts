// Local supervisor: npm run supervisor -- /dev/cu.PORT BUNDLE.json
// Holds the device's serial port and no key. Agents ask it for owner payments.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { AccountAddress } from '@concordium/web-sdk';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import { OWNER_ACCOUNT, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet, finalizedTime, transferOutcome } from '../packages/concordium/src/chain.js';
import { loadConfig } from '../packages/concordium/src/config.js';
import { jsonStore } from '../packages/concordium/src/json-store.js';
import { createSupervisor, SupervisorRefused, type OwnerRequest, type SupervisorState } from '../packages/concordium/src/supervisor.js';
import { DEVICE_KEY_INDEX, DeviceLink, verifyDeviceSignature } from './device.js';

const [port, bundlePath] = process.argv.slice(2);
if (!port || !bundlePath) throw new Error('Usage: npm run supervisor -- /dev/cu.PORT BUNDLE.json');
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile;
const config = loadConfig();
const node = await connectTestnet();
const owner = AccountAddress.fromBase58(OWNER_ACCOUNT);
const account = async (address: AccountAddress.Type) => node.getAccountInfo(address, (await node.getConsensusStatus()).lastFinalizedBlock);
const device = new DeviceLink(port, () => finalizedTime(node));

const supervisor = createSupervisor({
  owner: OWNER_ACCOUNT, deviceKeyIndex: DEVICE_KEY_INDEX, bundle: () => bundle, network: CONCORDIUM_TESTNET_CAIP2,
  store: jsonStore<SupervisorState>('.boop-state/supervisor.json', () => ({ records: [] })),
  now: () => Math.floor(Date.now() / 1000), device, verifySignature: verifyDeviceSignature,
  chain: {
    account: (hex) => account(AccountAddress.fromBuffer(Uint8Array.from(Buffer.from(hex, 'hex')).buffer)),
    ownerNonce: async () => {
      const [next, info] = await Promise.all([node.getNextAccountNonce(owner), account(owner)]);
      return { next: next.nonce.value, allFinal: next.allFinal, finalized: info.accountNonce.value };
    },
    finalizedTime: () => finalizedTime(node), outcome: (hash) => transferOutcome(node, hash),
  },
  onEvent: (r) => {
    console.log(JSON.stringify({ at: new Date().toISOString(), id: r.id, agent: r.agentId, amount: r.amount, status: r.status, approval: r.approval, reason: r.reason, transaction: r.transaction }));
    if (r.status === 'dropped' && r.digest) void device.report(r.digest, 'failed').catch(() => undefined);
  },
});
let recovering = false;
async function recover(): Promise<void> {
  if (recovering) return;
  recovering = true;
  try { await supervisor.recover(); } catch (error) { console.error(error instanceof Error ? error.message : error); } finally { recovering = false; }
}
device.onConnect = () => void recover();
device.onLine = (line) => { if (line.startsWith('button_pressed')) console.error(`device: ${line}`); };
setInterval(() => void recover(), 10_000);

async function json(req: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 32_768) throw new SupervisorRefused('too_large'); }
  try { return JSON.parse(body); } catch { throw new SupervisorRefused('bad_request'); }
}
const url = new URL(config.supervisor);
createServer((req, res) => {
  const send = (status: number, value: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  (async () => {
    // Local only: a web page rebinding its own name to 127.0.0.1 is not answered.
    if (req.headers.host !== url.host) { send(403, { refused: 'bad_host' }); return; }
    if (req.method === 'POST' && req.url === '/request') send(200, await supervisor.request(await json(req) as OwnerRequest));
    else if (req.method === 'POST' && req.url === '/settlement') {
      const { id, transaction } = await json(req) as { id: string; transaction: string };
      send(200, await supervisor.settlement(id, transaction));
    } else send(404, { error: 'not_found' });
  })().catch((error: unknown) => {
    if (error instanceof SupervisorRefused) { send(403, { refused: error.reason }); return; }
    console.error(error instanceof Error ? error.message : error);
    send(500, { error: 'internal' });
  });
}).listen(Number(url.port), url.hostname, () => console.log(`Boop supervisor on ${url.href}, bundle epoch ${bundle.epoch}`));
