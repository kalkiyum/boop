// Local supervisor: npm run supervisor -- [auto|/dev/cu.PORT|wifi] [BUNDLE.json]
// Holds the board's link (USB, Wi-Fi or both) and no key. Agents ask it for
// owner payments; the dashboard on the same address shows and drives the demo.
// Without a bundle it uses the newest docs/evidence/*-bundle-epoch-N.json and
// switches to any newer one as it appears.
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { AccountAddress } from '@concordium/web-sdk';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import { anchoredThrough, auditLog, brokenEntry, type AuditAnchor, type AuditEntry } from '../packages/concordium/src/audit.js';
import type { PurchaseState } from '../packages/concordium/src/agent-client.js';
import { checkBadge, createRegistryChecker, fetchAgentCard, readBadge } from '../packages/concordium/src/agent-badge.js';
import { accountHex, DEVICE_KEY, OWNER_ACCOUNT, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { deviceKeyIndex } from '../packages/concordium/src/bundle-verify.js';
import { connectTestnet, finalizedTime, transferOutcome } from '../packages/concordium/src/chain.js';
import { checkAnchor } from '../packages/concordium/src/commitment.js';
import { loadConfig } from '../packages/concordium/src/config.js';
import { jsonStore } from '../packages/concordium/src/json-store.js';
import { createSupervisor, SupervisorRefused, type OwnerRequest, type SupervisorDevice, type SupervisorState } from '../packages/concordium/src/supervisor.js';
import { DEVICE_KEY_INDEX, DeviceLink, verifyDeviceSignature } from './device.js';
import { Facts, Jobs, newestBundle, nextPolicy, startRelay, type Check } from './supervisor-control.js';
import { readWifiKey, UsbTransport, WifiTransport, WIFI_KEY_FILE, type Transport } from './transport.js';

const [port = 'auto', bundleArg] = process.argv.slice(2);
let bundlePath = bundleArg ?? newestBundle()?.path;
if (!bundlePath) throw new Error('Usage: npm run supervisor -- [auto|/dev/cu.PORT|wifi] [BUNDLE.json] (no bundle file found)');
const loadBundle = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as BundleFile;
let bundle = loadBundle(bundlePath);
/** A newer activation replaces the bundle; epochs only go up. */
function reloadBundle(): void {
  const newer = newestBundle();
  if (!newer || newer.epoch <= BigInt(bundle.epoch)) return;
  bundle = loadBundle(newer.path);
  bundlePath = newer.path;
  console.log(`Bundle epoch ${bundle.epoch} from ${newer.path}`);
}
setInterval(reloadBundle, 5000).unref();
const config = loadConfig();
const node = await connectTestnet();
const owner = AccountAddress.fromBase58(OWNER_ACCOUNT);
const account = async (address: AccountAddress.Type) => node.getAccountInfo(address, (await node.getConsensusStatus()).lastFinalizedBlock);
const audit = auditLog(jsonStore<AuditEntry[]>('.boop-state/audit.json', () => []));
const anchors = jsonStore<AuditAnchor[]>('.boop-state/audit-anchors.json', () => []);
if (brokenEntry(audit.entries()) !== undefined) throw new Error(`Audit log is broken at entry ${brokenEntry(audit.entries())}`);
let wifiKey = readWifiKey();
const transports: Transport[] = [];
if (port !== 'wifi') transports.push(new UsbTransport(port));
if (wifiKey) transports.push(new WifiTransport(wifiKey, (line) => console.error(line)));
if (!transports.length) throw new Error(`Wi-Fi only, but no pairing key at ${WIFI_KEY_FILE}: run npm run wifi:pair first`);
const device = new DeviceLink(transports, () => finalizedTime(node));
// Paired while running: start listening for the board without a restart.
if (!wifiKey) {
  const waitForPairing = setInterval(() => {
    try { wifiKey = readWifiKey(); } catch { return; }
    if (!wifiKey) return;
    clearInterval(waitForPairing);
    const wifi = new WifiTransport(wifiKey, (line) => console.error(line));
    device.add(wifi); // also appends to `transports`, which the link shares
    console.log('Wi-Fi pairing key found: listening for the device');
  }, 3000);
  waitForPairing.unref();
}
let asking = false;
// Scripts started from the dashboard borrow the board; meanwhile this process leaves it alone.
let busy = () => false;
const relay = startRelay(device, () => !busy() && !asking, (line) => console.error(line));
const lent = () => relay.lent() !== undefined;
const guarded: SupervisorDevice = {
  connected: () => device.connected() && !lent(),
  pay: (command, expected, onApproval) => (lent() ? Promise.resolve({ state: 'refused', reason: 'device_busy' }) : device.pay(command, expected, onApproval)),
  report: (digest, result, transaction) => (lent() ? Promise.reject(new Error('device lent')) : device.report(digest, result, transaction)),
};

const supervisor = createSupervisor({
  owner: OWNER_ACCOUNT, deviceKeyIndex: DEVICE_KEY_INDEX, bundle: () => bundle, network: CONCORDIUM_TESTNET_CAIP2,
  store: jsonStore<SupervisorState>('.boop-state/supervisor.json', () => ({ records: [] })),
  now: () => Math.floor(Date.now() / 1000), device: guarded, audit, verifySignature: verifyDeviceSignature,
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
    if (r.status === 'dropped' && r.digest) void guarded.report(r.digest, 'failed').catch(() => undefined);
  },
});
busy = () => supervisor.busy();
audit.recover(supervisor.records(), Math.floor(Date.now() / 1000)); // Changes a crash kept out of the log.
let recovering = false;
async function recover(): Promise<void> {
  if (recovering || lent()) return;
  recovering = true;
  try { await supervisor.recover(); } catch (error) { console.error(error instanceof Error ? error.message : error); } finally { recovering = false; }
}
// Ask a newly linked board what it saw on chain while we were apart.
device.onConnect = () => { void recover(); setTimeout(() => { if (device.connected() && !relay.lent()) device.send('chain'); }, 2000); };
// The last few things the board said, for the live panel.
const said: { at: number; line: string }[] = [];
// What the board itself read from the chain over its own Wi-Fi (chain_watch.cpp).
type ChainNotice = { alert: boolean; time: number; title: string; line1: string; line2: string; at: number };
const chainFeed: ChainNotice[] = [];
function boardSawOnChain(line: string): void {
  const m = /^BOOP_CHAIN(?:_LOG)? (alert|seen) (\d+) (.*?) \| (.*?) \| (.*)$/.exec(line);
  if (!m) return;
  const notice = { alert: m[1] === 'alert', time: Number(m[2]), title: m[3]!, line1: m[4]!, line2: m[5]!, at: Date.now() };
  if (chainFeed.some((n) => n.time === notice.time && n.title === notice.title && n.line1 === notice.line1 && n.line2 === notice.line2)) return;
  chainFeed.push(notice);
  if (chainFeed.length > 20) chainFeed.splice(0, chainFeed.length - 20);
  if (notice.alert) console.error(`board chain alert: ${notice.title} | ${notice.line1} | ${notice.line2}`);
}
device.onLine = (line) => {
  boardSawOnChain(line);
  if (line.startsWith('button_pressed')) console.error(`device: ${line}`);
  if (!line.startsWith('BOOP_STATE ') && !line.startsWith('BOOP_AGENT ') && !line.startsWith('BOOP_STATUS Idle')) said.push({ at: Date.now(), line: line.slice(0, 200) });
  if (said.length > 40) said.splice(0, said.length - 40);
};
setInterval(() => void recover(), 10_000);

async function json(req: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 32_768) throw new SupervisorRefused('too_large'); }
  try { return JSON.parse(body); } catch { throw new SupervisorRefused('bad_request'); }
}
// What the dashboard shows.
type DeviceState = Awaited<ReturnType<DeviceLink['state']>>;
let deviceState: { at: number; state: DeviceState } | undefined;
function refreshDevice(): void {
  if (!device.connected()) { deviceState = undefined; return; }
  if (lent()) return;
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
// --- Setup checklist and demo actions -------------------------------------------------
const ownerFacts = new Facts(async () => {
  const info = await account(owner);
  return { slot: deviceKeyIndex(info, DEVICE_KEY), threshold: info.accountThreshold, nonce: info.accountNonce.value.toString() };
}, 30_000);
const registryBadge = createRegistryChecker(); // Concordium's Agent Registry MCP server
const agentFacts = new Facts(async () => {
  const last = (await node.getConsensusStatus()).lastFinalizedBlock;
  return Promise.all(Object.entries(config.agents).map(async ([agentId, a]) => {
    const balance = await node.getAccountInfo(AccountAddress.fromBase58(a.wallet), last).then((i) => i.accountAvailableBalance.microCcdAmount.toString(), () => undefined);
    const badge = await readBadge(node, BigInt(a.badge), last).then((record) => checkBadge(record, { owner: accountHex(OWNER_ACCOUNT), wallet: accountHex(a.wallet) }, fetchAgentCard), (e: Error) => `unreadable: ${e.message}`);
    const registry = badge === 'ok' ? await registryBadge(BigInt(a.badge)) : undefined;
    return { agentId, wallet: a.wallet, badgeId: a.badge, badge, registry, balance };
  }));
}, 60_000);
const sellerFacts = new Facts(async () => {
  const service = Object.values(config.services)[0]!;
  const res = await fetch(service.url, { signal: AbortSignal.timeout(3000) });
  return res.status === 402;
}, 5000);
const ccd = (micro: string | bigint) => `${(Number(micro) / 1e6).toFixed(Number(micro) % 10_000 ? 3 : 2)} CCD`;
function setup(): Check[] {
  const links = device.links();
  const owner = ownerFacts.get(), agents = agentFacts.get(), seller = sellerFacts.get();
  const now = Math.floor(Date.now() / 1000);
  const state = deviceState?.state?.values;
  const research = agents?.find((a) => a.agentId === 'researcher');
  const leaf = bundle.agents.find((a) => a.agentId === 'researcher');
  const checks: Check[] = [
    links.via ? { id: 'board', label: 'Device connected', status: 'ok', detail: `${links.up.map((k) => (k === 'usb' ? 'USB' : 'Wi-Fi')).join(' + ')}${links.detail ? ` · ${links.detail}` : ''}${lent() ? ' · lent to a script' : ''}` }
      : { id: 'board', label: 'Device connected', status: 'fail', detail: device.problem ?? 'Plug the device into USB, or power it if it is paired for Wi-Fi.' },
    !owner ? { id: 'key', label: 'Device key on owner account', status: 'checking', detail: ownerFacts.error ?? 'Reading testnet…' }
      : owner.slot ? { id: 'key', label: 'Device key on owner account', status: 'ok', detail: `Credential ${owner.slot.credential}, key ${owner.slot.key} of ${OWNER_ACCOUNT.slice(0, 8)}… (threshold ${owner.threshold})` }
        : { id: 'key', label: 'Device key on owner account', status: 'fail', detail: 'Not bound on chain: see docs/DEVICE_ENROLLMENT.md.' },
    !wifiKey ? { id: 'wifi', label: 'Wi-Fi pairing', status: 'todo', detail: state?.wifi === 'online'
      ? 'The device is on Wi-Fi. Pair this laptop with it, with the device on USB: npm run wifi:pair -- supervisor --key-only'
      : 'Optional. Give the device Wi-Fi from your phone: join its hotspot Boop-Setup-… (password on the OLED), open 192.168.4.1, hold to confirm. Then: npm run wifi:pair -- supervisor --key-only' }
      : links.up.includes('wifi') ? { id: 'wifi', label: 'Wi-Fi pairing', status: 'ok', detail: `Linked over Wi-Fi (${transports.find((t) => t.kind === 'wifi')?.detail()})` }
        : { id: 'wifi', label: 'Wi-Fi pairing', status: 'todo', detail: `Paired; board ${state?.wifi ? `says Wi-Fi ${state.wifi}` : 'not on Wi-Fi'}. Same network as this laptop; allow incoming connections if macOS asks.` },
    !state?.chain || state.chain === 'off' ? { id: 'chain', label: 'Device watches the chain', status: 'todo', detail: 'Needs the device on Wi-Fi (see above). Then it reads its agents\' wallets and the owner account itself, and shows each payment on the OLED and at http://boop.local.' }
      : state.chain === 'ok' ? { id: 'chain', label: 'Device watches the chain', status: Number(state.flagged ?? 0) ? 'fail' : 'ok', detail: `Reading testnet itself: ${state.seen ?? 0} seen, ${state.flagged ?? 0} flagged since it started. Its own page: http://boop.local` }
        : { id: 'chain', label: 'Device watches the chain', status: 'checking', detail: `Board says chain watch ${state.chain}` },
    !research ? { id: 'agent', label: 'Agent identity (CIS-8004)', status: 'checking', detail: agentFacts.error ?? 'Reading the registry…' }
      : research.badge === 'ok' ? { id: 'agent', label: 'Agent identity (CIS-8004)', status: 'ok', detail: `researcher · badge #${research.badgeId} · wallet ${research.wallet.slice(0, 8)}… · Agent Card matches its on-chain hash · Verified by Concordium badge: ${research.registry === 'ok' ? 'valid (registry MCP)' : research.registry === 'registry_badge_invalid' ? 'INVALID (registry MCP)' : 'registry MCP unreachable'}` }
        : { id: 'agent', label: 'Agent identity (CIS-8004)', status: 'fail', detail: `badge #${research.badgeId}: ${research.badge}`, action: 'identity' },
    BigInt(bundle.expiresAt) > BigInt(now) && state?.epoch === bundle.epoch
      ? { id: 'bundle', label: 'Daily permission', status: 'ok', detail: `Epoch ${bundle.epoch}, ends ${new Date(Number(bundle.expiresAt) * 1000).toLocaleString()}`, action: 'activate' }
      : { id: 'bundle', label: 'Daily permission', status: 'todo', detail: BigInt(bundle.expiresAt) <= BigInt(now) ? `Epoch ${bundle.epoch} has ended. Activate a new one: the OLED pages through every limit; hold to sign.` : `Board has epoch ${state?.epoch ?? '?'}, host has ${bundle.epoch}.`, action: 'activate' },
    !research || !leaf ? { id: 'wallet', label: 'Agent wallet funded', status: 'checking', detail: 'Reading balance…' }
      : BigInt(research.balance ?? '0') >= BigInt(leaf.autoCap) ? { id: 'wallet', label: 'Agent wallet funded', status: 'ok', detail: `${ccd(research.balance ?? '0')} of ${ccd(leaf.walletCap)} cap`, action: 'topup' }
        : { id: 'wallet', label: 'Agent wallet funded', status: 'todo', detail: `${ccd(research.balance ?? '0')}: top up to the ${ccd(leaf.walletCap)} cap (hold to approve)`, action: 'topup' },
    seller === undefined ? { id: 'seller', label: 'Paid data service', status: 'checking', detail: sellerFacts.error ? 'Not running: npm run seller (demo:live starts it)' : 'Checking…' }
      : { id: 'seller', label: 'Paid data service', status: seller ? 'ok' : 'fail', detail: seller ? `${Object.keys(config.services).length} services on ${new URL(Object.values(config.services)[0]!.url).host}` : 'Answered without a payment request' },
  ];
  return checks;
}
const jobs = new Jobs((job) => {
  console.error(`job ${job.id} ${job.action} ended ${job.exitCode}`);
  if (job.action === 'activate') reloadBundle();
  ownerFacts.refresh(); agentFacts.refresh();
  deviceState = undefined;
});
type Action = { action: string; service?: string };
function startAction({ action, service }: Action) {
  const agent = 'researcher';
  const seen = BigInt(Math.max(Number(bundle.epoch), Number(deviceState?.state?.values.newest ?? 0)));
  const plan: Record<string, () => [string, string[]]> = {
    activate: () => { const policy = nextPolicy(seen); return [`Activate daily permission (epoch ${seen + 1n})`, ['scripts/bundle-activate.ts', 'supervisor', policy]]; },
    topup: () => [`Top up ${agent} wallet`, ['scripts/agent-topup.ts', 'supervisor', bundlePath!, agent]],
    buy: () => {
      if (!service || !Object.hasOwn(config.services, service)) throw new SupervisorRefused('unknown_service');
      return [`Agent buys ${service} (${ccd(config.services[service]!.priceMicroCCD)})`, ['scripts/agent-buy.ts', bundlePath!, agent, service]];
    },
    'attack-agent': () => ['Attack demo: malicious agent', ['scripts/attack-demo.ts', 'agent', bundlePath!]],
    'attack-host': () => ['Attack demo: compromised host', ['scripts/attack-demo.ts', 'host', 'supervisor', bundlePath!]],
    anchor: () => ['Anchor audit log on chain', ['scripts/audit-anchor.ts']],
    verify: () => ['Verify audit log', ['scripts/audit-verify.ts']],
    identity: () => ['Check agent identity', ['scripts/agent-register.ts', 'check', config.agents[agent]!.badge, agent]],
  };
  if (!Object.hasOwn(plan, action)) throw new SupervisorRefused('unknown_action');
  if (jobs.running()) throw new SupervisorRefused('another_action_running');
  if (supervisor.busy()) throw new SupervisorRefused('approval_in_progress');
  const [label, args] = plan[action]!();
  return jobs.run(action, label, args);
}

function dashboardState() {
  refreshDevice();
  refreshAnchors();
  return {
    now: Math.floor(Date.now() / 1000), owner: OWNER_ACCOUNT,
    bundle: { epoch: bundle.epoch, expiresAt: bundle.expiresAt, commitment: bundle.commitment.transactionHash,
      // Badge 0 is never a registered agent.
      agents: bundle.agents.map((a) => ({ ...a, simulated: a.badge === '0' })) },
    device: { connected: device.connected(), approving: supervisor.busy(), at: deviceState?.at, ...deviceState?.state,
      link: device.links(), wifiPaired: !!wifiKey, lent: relay.lent(), said: said.slice(-12), chain: chainFeed.slice(-12) },
    services: Object.entries(config.services).map(([id, s]) => ({ id, price: s.priceMicroCCD, description: s.description })),
    setup: setup(),
    job: jobs.current && { ...jobs.current, running: jobs.running(), lines: jobs.current.lines.slice(-120) },
    history: jobs.history.map(({ lines: _lines, ...j }) => j),
    records: supervisor.records().map(({ payment: _payment, command: _command, ...r }) => r),
    walletPurchases: walletPurchases(),
    audit: { entries: audit.entries(), anchors: anchors.read(), through, broken: brokenEntry(audit.entries()), problem: anchorProblem },
  };
}
const url = new URL(config.supervisor);
createServer((req, res) => {
  const send = (status: number, value: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  (async () => {
    // Local only: a web page rebinding its own name to 127.0.0.1 is not answered.
    if (req.headers.host !== url.host) { send(403, { refused: 'bad_host' }); return; }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }).end(readFileSync('scripts/dashboard.html'));
      return;
    }
    if (req.method === 'GET' && req.url === '/state') { send(200, dashboardState()); return; }
    if (req.method === 'POST' && (req.url === '/action' || req.url === '/action/stop')) {
      // Only this dashboard: a page elsewhere cannot set this header without a
      // preflight, which is never answered, and its Origin would differ.
      if (req.headers.origin !== url.origin || req.headers['x-boop'] !== '1' || !req.headers['content-type']?.startsWith('application/json')) { send(403, { refused: 'not_this_dashboard' }); return; }
      if (req.url === '/action/stop') { jobs.stop(); send(200, { stopped: true }); return; }
      const job = startAction(await json(req) as Action);
      send(200, { id: job.id, label: job.label });
      return;
    }
    if (req.method === 'POST' && req.url === '/request') {
      if (lent()) throw new SupervisorRefused('device_busy');
      send(200, await supervisor.request(await json(req) as OwnerRequest));
    }
    else if (req.method === 'POST' && req.url === '/settlement') {
      const { id, transaction } = await json(req) as { id: string; transaction: string };
      send(200, await supervisor.settlement(id, transaction));
    } else send(404, { error: 'not_found' });
  })().catch((error: unknown) => {
    if (error instanceof SupervisorRefused) { send(403, { refused: error.reason }); return; }
    console.error(error instanceof Error ? error.message : error);
    send(500, { error: 'internal' });
  });
}).listen(Number(url.port), url.hostname, () => console.log(`Boop supervisor on ${url.href}, bundle epoch ${bundle.epoch}, links: ${transports.map((t) => t.kind).join(' + ')}`));
