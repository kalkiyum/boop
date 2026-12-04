// Local supervisor: npm run supervisor -- /dev/cu.PORT BUNDLE.json
// Holds the device's serial port and no key. Agents ask it for owner payments.
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { AccountAddress } from '@concordium/web-sdk';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import { anchoredThrough, auditLog, brokenEntry, type AuditAnchor, type AuditEntry } from '../packages/concordium/src/audit.js';
import type { PurchaseState } from '../packages/concordium/src/agent-client.js';
import { OWNER_ACCOUNT, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet, finalizedTime, transferOutcome } from '../packages/concordium/src/chain.js';
import { checkAnchor } from '../packages/concordium/src/commitment.js';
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
const audit = auditLog(jsonStore<AuditEntry[]>('.boop-state/audit.json', () => []));
const anchors = jsonStore<AuditAnchor[]>('.boop-state/audit-anchors.json', () => []);
if (brokenEntry(audit.entries()) !== undefined) throw new Error(`Audit log is broken at entry ${brokenEntry(audit.entries())}`);
const device = new DeviceLink(port, () => finalizedTime(node));

const supervisor = createSupervisor({
  owner: OWNER_ACCOUNT, deviceKeyIndex: DEVICE_KEY_INDEX, bundle: () => bundle, network: CONCORDIUM_TESTNET_CAIP2,
  store: jsonStore<SupervisorState>('.boop-state/supervisor.json', () => ({ records: [] })),
  now: () => Math.floor(Date.now() / 1000), device, audit, verifySignature: verifyDeviceSignature,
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
audit.recover(supervisor.records(), Math.floor(Date.now() / 1000)); // Changes a crash kept out of the log.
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
// What the dashboard shows: read-only, no key, no action.
type DeviceState = Awaited<ReturnType<DeviceLink['state']>>;
let deviceState: { at: number; state: DeviceState } | undefined;
let asking = false;
function refreshDevice(): void {
  if (!device.connected()) { deviceState = undefined; return; }
  // Never while an approval is on the screen.
  if (asking || supervisor.busy() || (deviceState && Date.now() - deviceState.at < 4000)) return;
  asking = true;
  device.state().then((state) => { if (state) deviceState = { at: Date.now(), state }; }, () => undefined).finally(() => { asking = false; });
}
// A finalized anchor stays finalized, so each one is asked about until it is found.
const proven = new Set<string>();
let anchorsAskedAt = 0, through = 0, anchorProblem: string | undefined;
function refreshAnchors(): void {
  if (Date.now() - anchorsAskedAt < 5000) return;
  anchorsAskedAt = Date.now();
  anchoredThrough({ entries: audit.entries(), anchors: anchors.read() }, async (anchor, data) => {
    // Keyed on what was checked: the same transaction under another entry is not proven.
    const key = `${anchor.transaction}:${data.toString('hex')}`;
    if (!proven.has(key) && await checkAnchor(node, config.sponsor, anchor.transaction, data)) proven.add(key);
    return proven.has(key);
  }).then((n) => { through = n; anchorProblem = undefined; }, (error: unknown) => { through = 0; anchorProblem = error instanceof Error ? error.message : 'anchor check failed'; });
}
/** Small purchases the agent made from its own wallet; this host did not see them happen. */
function walletPurchases(): unknown[] {
  return bundle.agents.flatMap((a) => {
    const path = `.boop-state/purchases-${a.agentId}.json`;
    if (!existsSync(path)) return [];
    return (JSON.parse(readFileSync(path, 'utf8')) as PurchaseState).records.filter((r) => !r.ownerRequest)
      .map((r) => ({ agentId: a.agentId, epoch: r.epoch, amount: r.amount, payTo: r.payTo, status: r.status, transaction: r.transaction }));
  });
}
function dashboardState() {
  refreshDevice();
  refreshAnchors();
  return {
    now: Math.floor(Date.now() / 1000), owner: OWNER_ACCOUNT,
    bundle: { epoch: bundle.epoch, expiresAt: bundle.expiresAt, commitment: bundle.commitment.transactionHash,
      // Badge 0 is never a registered agent.
      agents: bundle.agents.map((a) => ({ ...a, simulated: a.badge === '0' })) },
    device: { connected: device.connected(), approving: supervisor.busy(), at: deviceState?.at, ...deviceState?.state },
    records: supervisor.records().map(({ payment: _payment, command: _command, ...r }) => r),
    walletPurchases: walletPurchases(),
    audit: { entries: audit.entries(), anchors: anchors.read(), through, broken: brokenEntry(audit.entries()), problem: anchorProblem },
  };
}
const page = readFileSync('scripts/dashboard.html');
const url = new URL(config.supervisor);
createServer((req, res) => {
  const send = (status: number, value: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  (async () => {
    // Local only: a web page rebinding its own name to 127.0.0.1 is not answered.
    if (req.headers.host !== url.host) { send(403, { refused: 'bad_host' }); return; }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }).end(page);
      return;
    }
    if (req.method === 'GET' && req.url === '/state') { send(200, dashboardState()); return; }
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
