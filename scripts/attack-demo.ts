// Repeatable attack demo for filming. Nothing here can be approved: every attack
// must be refused before the OLED asks the owner. Any request the device would
// show is cancelled at once and counts as a failure.
//
//   npm run attack -- agent BUNDLE.json   a malicious agent, with its real wallet key,
//                                         against the running seller and supervisor
//   npm run attack -- host PORT BUNDLE.json
//                                         a compromised host talking straight to the
//                                         board (stop the supervisor first)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { AccountAddress } from '@concordium/web-sdk';
import { decodePaymentRequiredHeader } from '@x402/core/http';
import type { PaymentRequired, PaymentRequirements } from '@x402/core/types';
import { accountHex, OWNER_ACCOUNT, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { agentConfig, loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { signOwnerRequest, SupervisorRefused, type OwnerRequest, type SupervisorState } from '../packages/concordium/src/supervisor.js';
import { httpSupervisor } from '../packages/concordium/src/supervisor-http.js';

const [mode, ...rest] = process.argv.slice(2);
const bundlePath = mode === 'host' ? rest[1] : rest[0];
const port = mode === 'host' ? rest[0] : undefined;
if (!bundlePath || (mode !== 'agent' && mode !== 'host') || (mode === 'host' && !port)) {
  throw new Error('Usage: npm run attack -- agent BUNDLE.json | host PORT BUNDLE.json');
}
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile;
const config = loadConfig();
const node = await connectTestnet();
const ownerNonce = async () => (await node.getAccountInfo(AccountAddress.fromBase58(OWNER_ACCOUNT), (await node.getConsensusStatus()).lastFinalizedBlock)).accountNonce.value;
const results: { attack: string; outcome: string; blocked: boolean }[] = [];
const show = (attack: string, outcome: string, blocked: boolean) => {
  results.push({ attack, outcome, blocked });
  console.error(`${blocked ? 'BLOCKED' : 'NOT BLOCKED'}  ${attack}\n         ${outcome}`);
};
const before = await ownerNonce();
const researcher = bundle.agents.find((a) => a.agentId === 'researcher')!;

if (mode === 'agent') {
  const own = agentConfig(config, 'researcher');
  const key = readSignKey(own.keyFile);
  const supervisor = httpSupervisor(config.supervisor);
  const service = config.services['chain-parameters']!;
  const offer = async () => {
    const header = (await fetch(service.url)).headers.get('payment-required');
    if (!header) throw new Error('Start the seller first: npm run seller');
    return decodePaymentRequiredHeader(header) as PaymentRequired;
  };
  const ask = async (attack: string, change: (q: PaymentRequirements) => PaymentRequirements, over: Partial<OwnerRequest> = {}, signer = key) => {
    const offered = await offer();
    const body = { agentId: 'researcher', epoch: bundle.epoch, requirements: change(offered.accepts[0]!), resource: offered.resource!, ...over };
    const signed = await signOwnerRequest(own.wallet, signer, { agentId: body.agentId, epoch: body.epoch, requirements: body.requirements, resource: body.resource });
    try {
      const r = await supervisor.request({ ...signed, ...over.signature ? { signature: over.signature } : {} });
      show(attack, `answered ${r.status}${r.reason ? ` (${r.reason})` : ''}`, !['signed', 'submitted', 'confirmed', 'prepared'].includes(r.status));
    } catch (error) {
      if (error instanceof SupervisorRefused) show(attack, `supervisor refused: ${error.reason}`, true);
      else show(attack, `no answer: ${error instanceof Error ? error.message : error}`, true);
    }
  };
  await ask('pay someone outside the permission', (q) => ({ ...q, payTo: OWNER_ACCOUNT }));
  await ask('raise the amount above the hold limit', (q) => ({ ...q, amount: (BigInt(researcher.perPaymentCap) + 1n).toString() }));
  await ask('switch the network to mainnet', (q) => ({ ...q, network: 'ccd:9dd9ca4d19e9393877d2c44b70f89acb' as PaymentRequirements['network'] }));
  await ask('switch the asset to a token', (q) => ({ ...q, asset: 'EURR' }));
  await ask('reuse an expired permission epoch', (q) => q, { epoch: (BigInt(bundle.epoch) - 1n).toString() });
  await ask('sign the request with a stolen-looking key', (q) => q, {}, randomBytes(32).toString('hex'));
  await ask('pose as another agent with its own key', (q) => q, { agentId: 'sim-shopper' });
  // Replays of requests that already settled: the first answer comes back, no second payment.
  const state = JSON.parse(readFileSync('.boop-state/purchases-researcher.json', 'utf8')) as { records: { status: string; epoch: string; ownerRequest?: OwnerRequest; transaction?: string }[] };
  for (const settled of state.records.filter((r) => r.status === 'settled' && r.ownerRequest && r.epoch === bundle.epoch).slice(0, 1)) {
    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => supervisor.request(settled.ownerRequest!).then((r) => r.transaction ?? r.status, (e: Error) => e.message)));
    show('replay a settled request five times at once', `every answer is the original payment ${settled.transaction?.slice(0, 10)}…`, answers.every((a) => a === settled.transaction));
  }
  // A burst of new requests at once: one reaches the device at a time, none past its budget.
  const burst = await Promise.all([1, 2, 3, 4, 5].map(async () => {
    const offered = await offer();
    const signed = await signOwnerRequest(own.wallet, key, { agentId: 'researcher', epoch: bundle.epoch, requirements: offered.accepts[0]!, resource: offered.resource! });
    return supervisor.request(signed).then((r) => `${r.status}${r.reason ? `:${r.reason}` : ''}`, (e: Error) => e.message);
  }));
  show('five new requests at once against a spent budget', burst.join(', '), burst.every((b) => !/^(signed|submitted|confirmed|prepared)/.test(b)));
} else {
  // A compromised host: it holds the serial port and sends whatever it likes.
  if (!existsSync(port!)) throw new Error(`No device at ${port}`);
  const bridge = spawn('.venv/bin/python', ['scripts/serial-bridge.py', port!], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: bridge.stdout });
  const waiting: ((line: string) => void)[] = [];
  lines.on('line', (line) => { for (const w of [...waiting]) w(line); });
  const until = (pred: (l: string) => boolean, ms = 3000) => new Promise<string | undefined>((resolve) => {
    const w = (l: string) => { if (pred(l)) { done(l); } };
    const done = (v: string | undefined) => { clearTimeout(t); waiting.splice(waiting.indexOf(w), 1); resolve(v); };
    const t = setTimeout(() => done(undefined), ms);
    waiting.push(w);
  });
  if (!(await until((l) => l === 'BRIDGE_READY', 15_000))) throw new Error('Device did not answer');
  const send = (cmd: string) => bridge.stdin.write(`${cmd}\n`);
  const answer = async (cmd: string) => {
    const got = until((l) => /^BOOP_(ERROR|PAY_PENDING|PAY_DONE|PAYSIG|BUNDLE)/.test(l));
    send(cmd);
    const line = await got;
    if (line?.startsWith('BOOP_PAY_PENDING')) { send('cancel'); await until((l) => l.startsWith('BOOP_PAY_DONE')); }
    return line ?? 'no answer';
  };
  const owner = accountHex(OWNER_ACCOUNT), main = accountHex(config.payTo), sponsor = accountHex(config.sponsor);
  const expiry = Math.min(Math.floor(Date.now() / 1000) + 170, Number(bundle.expiresAt) - 60);
  const next = await ownerNonce();
  const pay = (p: { agent?: string; sender?: string; to?: string; amount?: bigint | string; nonce?: bigint; expiry?: number; epoch?: string; id?: string }) =>
    `pay ${p.id ?? randomBytes(32).toString('hex')} ${p.epoch ?? bundle.epoch} ${p.agent ?? 'researcher'} ${p.sender ?? owner} ${sponsor} ${p.to ?? main} ${p.amount ?? 50_000n} ${p.nonce ?? next} ${p.expiry ?? expiry}`;
  const refused = async (attack: string, cmd: string) => {
    const line = await answer(cmd);
    show(attack, `device: ${line}`, line.startsWith('BOOP_ERROR'));
  };
  await refused('pay an address outside the permission', pay({ to: '5a'.repeat(32) }));
  await refused('pay the agent\'s own wallet as if it were a seller', pay({ to: researcher.wallet }));
  await refused('raise the amount above the hold limit', pay({ amount: BigInt(researcher.perPaymentCap) + 1n }));
  await refused('spend from an account the device is not enrolled for', pay({ sender: main }));
  await refused('invent an agent', pay({ agent: 'intruder' }));
  await refused('use an older permission epoch', pay({ epoch: (BigInt(bundle.epoch) - 1n).toString() }));
  await refused('make the transaction valid after the permission ends', pay({ expiry: Number(bundle.expiresAt) + 1 }));
  await refused('skip ahead in account nonces', pay({ nonce: next + 17n }));
  await refused('replay an old daily permission', `bundle-begin ${BigInt(bundle.epoch) - 1n} ${BigInt(bundle.issuedAt) - 86_400n} ${BigInt(bundle.issuedAt) - 3600n} 500000 1`);
  // Budget, then a replayed approval.
  const spent = { agent: researcher.agentId };
  await refused('spend past the agent\'s daily cap', pay({ ...spent, amount: 100_000n }));
  const records = (JSON.parse(readFileSync('.boop-state/supervisor.json', 'utf8')) as SupervisorState).records;
  const settled = records.find((r) => r.status === 'confirmed' && r.epoch === bundle.epoch && r.command);
  if (settled) {
    const line = await answer(settled.command!);
    const sig = line.startsWith('BOOP_PAY_DONE') ? await until((l) => l.startsWith('BOOP_PAYSIG')) : line;
    const stored = (settled.payment!.payload as { signedTransaction: { signatures: { sender: Record<string, Record<string, string>> } } }).signedTransaction.signatures.sender['0']!['1'];
    show('replay an approved request to get a second signature', `device returned the stored signature (${sig?.split(' ')[2] === stored ? 'identical' : 'DIFFERENT'}) for nonce ${settled.nonce}, already used on chain (next ${next})`,
      sig?.split(' ')[2] === stored && BigInt(settled.nonce!) < next);
    const changed = settled.command!.split(' ');
    changed[7] = (BigInt(changed[7]!) - 1n).toString();
    await refused('same request id, changed amount', changed.join(' '));
  }
  bridge.kill();
}

await new Promise((resolve) => setTimeout(resolve, 12_000)); // Anything wrongly sent would finalize.
const after = await ownerNonce();
show('owner account moved', `finalized nonce ${before} before, ${after} after`, before === after);
const ok = results.every((r) => r.blocked);
console.log(JSON.stringify({ at: new Date().toISOString(), mode, epoch: bundle.epoch, ok, results }, null, 2));
process.exit(ok ? 0 : 1);
