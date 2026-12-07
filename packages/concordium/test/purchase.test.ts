import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, test } from 'node:test';
import { AccountAddress, type AccountInfo } from '@concordium/web-sdk';
import type { PaymentPayload } from '@x402/core/types';
import { bundleSignDigest, buildBundle, commitmentData, encodeEnvelope, envelopeHash, type AgentLeaf } from '../../protocol/src/bundle.js';
import { createAgent, preflight, PurchaseRefused, type PurchaseState } from '../src/agent-client.js';
import { cardHash, createRegistryChecker, type BadgeRecord, type RegistryVerdict } from '../src/agent-badge.js';
import { bundleLeaves, type BundleFile } from '../src/bundle-file.js';
import type { TransferOutcome } from '../src/chain.js';
import { memoryStore, type Store } from '../src/json-store.js';
import { createSeller, emptySellerState, type SellerDeps, type SellerState } from '../src/seller.js';
import { createSupervisor, type DeviceResult, type OwnerRequest, type SupervisorState } from '../src/supervisor.js';
import { issueRequestId, memoMatches, requestIdValid, wireTransaction } from '../src/x402-payment.js';
import { TESTNET_GENESIS } from '../src/network.js';

// Real HTTP between the real agent client and the real seller; chain,
// facilitator and device key are software stand-ins (no funds, no network).
const addr = (byte: number) => AccountAddress.toBase58(AccountAddress.fromBuffer(new Uint8Array(32).fill(byte).buffer));
const hexOf = (byte: number) => Buffer.alloc(32, byte).toString('hex');
const NETWORK = `ccd:${TESTNET_GENESIS.slice(0, 32)}` as const;
const OWNER = 0x11, WALLET = 0x55, SELLER = 0x33, SPONSOR = 0x44;
const T0 = 1_800_000_000;
const CARD = Buffer.from(JSON.stringify({ name: 'researcher', registrations: [{ agentId: 7, agentRegistry: `${NETWORK}:12802.0` }] }));

function ed() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { pub: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'), privateKey };
}
const WALLET_PUB = createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 0x77)]), format: 'der', type: 'pkcs8' }))
  .export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const device: { pub: string; privateKey: KeyObject } = ed();
const ownerAccount = {
  accountAddress: AccountAddress.fromBase58(addr(OWNER)), accountThreshold: 1,
  accountCredentials: { 0: { value: { contents: { credentialPublicKeys: { threshold: 1, keys: { 1: { schemeId: 'Ed25519', verifyKey: device.pub } } } } } } },
} as unknown as Pick<AccountInfo, 'accountThreshold' | 'accountCredentials' | 'accountAddress'>;

function bundleFile(epoch = 3n, over: Partial<AgentLeaf> = {}): BundleFile {
  const leaf: AgentLeaf = { agentId: 'researcher', wallet: hexOf(WALLET), badge: 7n, dailyCap: 150_000n, perPaymentCap: 120_000n, walletCap: 100_000n, autoCap: 50_000n, supervisedCap: 100_000n, payees: [{ address: hexOf(SELLER), label: 'Boop demo API' }], ...over };
  const bundle = buildBundle({ genesis: TESTNET_GENESIS, owner: hexOf(OWNER), deviceKey: device.pub, epoch, issuedAt: BigInt(T0), expiresAt: BigInt(T0 + 3600), totalBudget: 500_000n }, [leaf]);
  const envelope = encodeEnvelope(bundle.envelope);
  return {
    envelope: envelope.toString('hex'), envelopeHash: envelopeHash(envelope), signature: sign(null, bundleSignDigest(hexOf(OWNER), envelope), device.privateKey).toString('hex'),
    epoch: epoch.toString(), issuedAt: String(T0), expiresAt: String(T0 + 3600), leaves: bundleLeaves(bundle), agents: [],
    commitment: { transactionHash: 'c0'.repeat(32), blockHash: '', data: commitmentData(envelope).toString('hex') },
  };
}

const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

async function world(options: { price?: string; payTo?: number; file?: BundleFile; path?: string; sellerStore?: Store<SellerState>; chain?: Map<string, TransferOutcome>; device?: DeviceResult[]; registry?: RegistryVerdict } = {}) {
  const file = options.file ?? bundleFile();
  const w = {
    now: T0 + 60, balance: 200_000n, nonce: 1n, ownerNonce: 11n, deviceAsked: [] as string[], deviceOnline: true, supervisorDown: false, finalizedTime: T0 + 60,
    chain: options.chain ?? new Map<string, TransferOutcome>(), forge: undefined as ((res: Response) => Response) | undefined, settles: 0, landOnSettle: true, dropResponse: 0, badge: undefined as BadgeRecord | undefined,
    card: CARD as Buffer, commitments: new Set([file.commitment.data]), decisions: [] as Record<string, unknown>[], url: '',
    file, sellerStore: options.sellerStore ?? memoryStore<SellerState>(emptySellerState()), agentStore: memoryStore<PurchaseState>({ records: [] }),
  };
  w.badge = { tokenId: 7n, owner: hexOf(OWNER), wallet: hexOf(WALLET), uri: 'https://x.io/a', cardHash: cardHash(CARD), revoked: false };
  const hashOf = (payload: PaymentPayload) => createHash('sha256').update(JSON.stringify(payload.payload)).digest('hex');
  const land = (payload: PaymentPayload) => {
    const tx = wireTransaction(payload.payload)!;
    w.chain.set(hashOf(payload), { state: 'finalized', sender: tx.header.sender, recipient: tx.payload.toAddress, amount: tx.payload.amount, memo: String(tx.payload.memo).slice(4) });
    w.balance -= BigInt(tx.payload.amount);
    if (tx.header.sender === addr(OWNER)) w.ownerNonce = BigInt(tx.header.nonce) + 1n; else w.nonce = BigInt(tx.header.nonce) + 1n;
  };
  const deps: SellerDeps = {
    path: options.path ?? '/report', description: 'test', secret: Buffer.alloc(32, 9), now: () => w.now, store: w.sellerStore,
    requirements: { scheme: 'exact', network: NETWORK, asset: 'CCD', amount: options.price ?? '50000', payTo: addr(options.payTo ?? SELLER), maxTimeoutSeconds: 180, extra: { feePayer: addr(SPONSOR) } },
    deliver: (agentId, transaction) => ({ report: 'data', agentId, transaction }),
    facilitator: {
      verify: async (payload) => {
        const tx = wireTransaction(payload.payload)!;
        if (tx.header.expiry <= w.now) return { isValid: false, invalidReason: 'transaction_expired' };
        return BigInt(tx.header.nonce) === (tx.header.sender === addr(OWNER) ? w.ownerNonce : w.nonce) ? { isValid: true, payer: tx.header.sender } : { isValid: false, invalidReason: 'preflight_nonce_mismatch' };
      },
      settle: async (payload) => {
        w.settles++;
        if (w.landOnSettle) land(payload);
        return { success: w.landOnSettle, network: NETWORK, transaction: hashOf(payload), payer: '' };
      },
    },
    transactionHash: async (payload) => hashOf(payload),
    outcome: async (hash) => w.chain.get(hash) ?? { state: 'absent' },
    ownerAccount: async () => ownerAccount,
    commitment: async (_hash, data) => w.commitments.has(data.toString('hex')),
    badge: async () => w.badge, fetchCard: async () => w.card, onDecision: (d) => w.decisions.push(d),
    ...(options.registry ? { registryBadge: async () => options.registry! } : {}),
  };
  const handle = createSeller(deps);
  const server = createServer((req, res) => { handle(req, res).catch(() => res.writeHead(500).end('{}')); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  w.url = `http://127.0.0.1:${(server.address() as { port: number }).port}${options.path ?? '/report'}`;
  const supervisor = createSupervisor({
    owner: addr(OWNER), deviceKeyIndex: 1, bundle: () => ({ ...file, agents: [{ agentId: 'researcher', wallet: hexOf(WALLET), perPaymentCap: '120000', payees: [{ address: hexOf(SELLER), label: 'x' }] }] }) as unknown as BundleFile,
    network: NETWORK, store: memoryStore<SupervisorState>({ records: [] }), now: () => w.now, verifySignature: () => true,
    device: {
      connected: () => w.deviceOnline, report: async () => undefined,
      pay: async (command, expected) => {
        w.deviceAsked.push(command);
        return options.device?.shift() ?? { state: 'approved', signature: sign(null, Buffer.from(expected.digest, 'hex'), device.privateKey).toString('hex') };
      },
    },
    chain: {
      account: async () => ({
        accountAddress: AccountAddress.fromBase58(addr(WALLET)), accountThreshold: 1,
        accountCredentials: { 0: { value: { contents: { credentialPublicKeys: { threshold: 1, keys: { 0: { schemeId: 'Ed25519', verifyKey: WALLET_PUB } } } } } } },
      }) as unknown as AccountInfo,
      ownerNonce: async () => ({ next: w.ownerNonce, allFinal: true, finalized: w.ownerNonce }),
      finalizedTime: async () => w.finalizedTime, outcome: async (hash) => w.chain.get(hash) ?? { state: 'absent' },
    },
  });
  const agent = createAgent({
    ...(options.device ? {
      owner: addr(OWNER), supervisor: {
        request: async (r: OwnerRequest) => { const answer = await supervisor.request(r); if (w.supervisorDown) throw new Error('down'); return answer; },
        settlement: supervisor.settlement,
      },
    } : {}),
    agentId: 'researcher', wallet: addr(WALLET), signKey: '77'.repeat(32), bundle: file, network: NETWORK, store: w.agentStore, now: () => w.now,
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (init?.headers && 'PAYMENT-SIGNATURE' in (init.headers as object) && w.dropResponse-- > 0) throw new Error('connection lost');
      const paying = init?.headers && 'PAYMENT-SIGNATURE' in (init.headers as object);
      return w.forge && (paying || !init?.headers) ? w.forge(response) : response;
    },
    chain: {
      ownerAccount: async () => ownerAccount, commitment: async (_h, data) => w.commitments.has(data.toString('hex')),
      wallet: async () => ({ balance: w.balance, nonce: w.nonce }), outcome: async (hash) => w.chain.get(hash) ?? { state: 'absent' },
      finalizedTime: async () => w.finalizedTime, finalizedNonce: async (payer) => (payer === 'owner' ? w.ownerNonce : w.nonce),
    },
  });
  return { w, agent, land, supervisor };
}
async function refused(promise: Promise<unknown>, by: 'agent' | 'seller', reason: string) {
  await assert.rejects(promise, (e: unknown) => { assert.ok(e instanceof PurchaseRefused, String(e)); assert.equal(`${e.by}:${e.reason}`, `${by}:${reason}`); return true; });
}

test('agent buys a service, seller delivers once, payment carries the request memo', async () => {
  const { w, agent } = await world();
  const bought = await agent.buy(w.url);
  assert.equal((bought.body as { report: string }).report, 'data');
  assert.equal(w.settles, 1);
  const record = w.agentStore.read().records[0]!;
  assert.equal(record.status, 'settled');
  assert.ok(memoMatches(wireTransaction(record.payment.payload)!.payload.memo, record.requestId));
  assert.equal(w.sellerStore.read().epochs[hexOf(OWNER)], '3');
  await agent.buy(w.url); await agent.buy(w.url);
  assert.equal(w.settles, 3);
  w.balance = 999_999n;
  await refused(agent.buy(w.url), 'agent', 'daily_cap'); // 3 x 50,000 of 150,000 spent
});

test('agent refuses out-of-scope offers before signing anything', async () => {
  for (const [options, reason] of [
    [{ payTo: 0x77 }, 'payee_not_allowed'], [{ price: '50001' }, 'amount_over_cap'],
  ] as const) {
    const { w, agent } = await world(options);
    await refused(agent.buy(w.url), 'agent', reason);
    assert.equal(w.agentStore.read().records.length, 0);
  }
  const poor = await world(); poor.w.balance = 49_999n;
  await refused(poor.agent.buy(poor.w.url), 'agent', 'insufficient_balance');
  const late = await world(); late.w.now = T0 + 3600;
  await refused(late.agent.buy(late.w.url), 'agent', 'expired');
  const closing = await world(); closing.w.now = T0 + 3600 - 60; // payment would outlive the lease
  await refused(closing.agent.buy(closing.w.url), 'agent', 'expiry_after_bundle');
  const unpublished = await world(); unpublished.w.commitments.clear();
  await refused(unpublished.agent.buy(unpublished.w.url), 'agent', 'commitment_missing');
  assert.equal(late.w.agentStore.read().records.length + closing.w.agentStore.read().records.length, 0);
});

test('seller independently refuses: expired, superseded, badge and card problems', async () => {
  // The lease ends between the agent signing and the seller checking.
  const expired = await world();
  const agentNow = expired.w;
  const clock = [T0 + 60, T0 + 60, T0 + 60, T0 + 60, T0 + 60];
  Object.defineProperty(agentNow, 'now', { get: () => (clock.length ? clock.shift() : T0 + 3600) });
  await assert.rejects(expired.agent.buy(expired.w.url), PurchaseRefused);
  assert.equal(expired.w.settles, 0);

  const superseded = await world();
  superseded.w.sellerStore.write({ epochs: { [hexOf(OWNER)]: '4' }, payments: {} });
  await refused(superseded.agent.buy(superseded.w.url), 'seller', 'superseded');
  for (const [change, reason] of [
    [{ revoked: true }, 'badge_revoked'], [{ owner: hexOf(0x99) }, 'badge_owner_mismatch'], [{ wallet: hexOf(0x99) }, 'badge_wallet_mismatch'],
  ] as const) {
    const { w, agent } = await world();
    w.badge = { ...w.badge!, ...change };
    await refused(agent.buy(w.url), 'seller', reason);
    assert.equal(w.settles, 0);
    assert.deepEqual(w.sellerStore.read().payments, {});
  }
  const tampered = await world(); tampered.w.card = Buffer.concat([CARD, Buffer.from(' ')]);
  await refused(tampered.agent.buy(tampered.w.url), 'seller', 'card_mismatch');
});

test('seller also asks the Agent Registry MCP server: invalid badge refused, unreachable server noted', async () => {
  const invalid = await world({ registry: 'registry_badge_invalid' });
  await refused(invalid.agent.buy(invalid.w.url), 'seller', 'registry_badge_invalid');
  assert.equal(invalid.w.settles, 0);
  for (const registry of ['ok', 'registry_unavailable'] as const) {
    const { w, agent } = await world({ registry });
    await agent.buy(w.url);
    assert.equal(w.settles, 1);
    assert.ok(w.decisions.some((d) => d.decision === 'registry_check' && d.registry === registry));
  }
});

test('registry checker: token address once, verdict cached, failures not cached', async () => {
  const calls: string[] = [];
  let valid = true, down = false, clock = 0;
  const check = createRegistryChecker(async (tool, args) => {
    calls.push(tool);
    if (down) throw new Error('offline');
    if (tool === 'token_address') return { token_address: `addr${String(args.token_id)}` };
    return { token_id: '7', badge_valid: valid };
  }, () => clock, 1000);
  assert.equal(await check(7n), 'ok');
  assert.equal(await check(7n), 'ok');
  assert.deepEqual(calls, ['token_address', 'check_badge']);
  clock = 2000; valid = false;
  assert.equal(await check(7n), 'registry_badge_invalid');
  clock = 4000; down = true;
  assert.equal(await check(7n), 'registry_unavailable');
  down = false; valid = true;
  assert.equal(await check(7n), 'ok');
  assert.equal(await createRegistryChecker(async () => ({ token_address: 'x', token_id: '8', badge_valid: true }))(7n), 'registry_unavailable');
});

test('lost response: the same payment is redelivered, never paid twice', async () => {
  const { w, agent } = await world();
  w.dropResponse = 1;
  await refused(agent.buy(w.url), 'seller', 'no_response');
  assert.equal(w.settles, 1);
  const again = await agent.buy(w.url);
  assert.equal(again.resumed, true);
  assert.equal((again.body as { report: string }).report, 'data');
  assert.equal(w.settles, 1);
  assert.equal(w.agentStore.read().records.length, 1);
});

test('unknown settlement: no new payment until the chain decides', async () => {
  const { w, agent, land } = await world();
  w.landOnSettle = false;
  await refused(agent.buy(w.url), 'seller', 'settlement_unknown');
  const record = w.agentStore.read().records[0]!;
  assert.equal(record.status, 'open');
  await refused(agent.buy('http://127.0.0.1:1/other'), 'agent', 'earlier_payment_unresolved');
  land(record.payment); // it lands late
  const resumed = await agent.buy(w.url);
  assert.equal(resumed.resumed, true);
  assert.equal(w.sellerStore.read().payments[`${addr(WALLET)}:1`]!.status, 'settled');

  // Never lands: a finalized block past the expiry frees the reservation.
  const lost = await world();
  lost.w.landOnSettle = false;
  await refused(lost.agent.buy(lost.w.url), 'seller', 'settlement_unknown');
  lost.w.now += 121; lost.w.finalizedTime += 120; // at the expiry: not yet proof
  await assert.rejects(lost.agent.buy(lost.w.url), PurchaseRefused);
  assert.equal(lost.w.agentStore.read().records.length, 1);
  lost.w.finalizedTime += 1; lost.w.landOnSettle = true;
  lost.w.sellerStore.write({ epochs: {}, payments: {} });
  const fresh = await lost.agent.buy(lost.w.url);
  assert.equal(fresh.resumed, false);
  assert.deepEqual(lost.w.agentStore.read().records.map((r) => r.status), ['dropped', 'settled']);
});

test('a used payment cannot be replayed for another request', async () => {
  const { w, agent } = await world();
  await agent.buy(w.url);
  const record = w.agentStore.read().records[0]!;
  const { encodePaymentSignatureHeader } = await import('@x402/core/http');
  const permission = Buffer.from(JSON.stringify((await import('../src/bundle-file.js')).presentFor(w.file, 'researcher'))).toString('base64');
  const post = async (payment: PaymentPayload, perm = permission) => {
    const r = await fetch(w.url, { headers: { 'PAYMENT-SIGNATURE': encodePaymentSignatureHeader(payment), 'BOOP-PERMISSION': perm } });
    return `${r.status}:${((await r.json()) as { error?: string }).error}`;
  };
  const withRequest = (requestId: string, nonce?: number): PaymentPayload => {
    const copy = structuredClone(record.payment);
    copy.accepted.extra.requestId = requestId;
    if (nonce !== undefined) (copy.payload as { signedTransaction: { header: { nonce: number } } }).signedTransaction.header.nonce = nonce;
    return copy;
  };
  const fresh = issueRequestId(Buffer.alloc(32, 9), w.now);
  assert.equal(await post(withRequest(fresh)), '409:payment_already_used');
  assert.equal(await post(withRequest(fresh, 2)), '402:request_memo_mismatch');
  assert.equal(await post(withRequest('forged', 2)), '402:request_expired');
  assert.equal(await post(withRequest(issueRequestId(Buffer.alloc(32, 8), w.now), 2)), '402:request_expired');
  assert.equal(await post(withRequest(fresh, 2), Buffer.from('{}').toString('base64')), '403:bad_permission_encoding');
  const cheaper = withRequest(fresh, 2); cheaper.accepted.amount = '1';
  assert.equal(await post(cheaper), '402:requirements_mismatch');
  assert.equal(w.settles, 1);
});

test('request ids expire and are bound to the issuing seller', () => {
  const secret = Buffer.alloc(32, 1);
  const id = issueRequestId(secret, 1000, 300);
  assert.equal(requestIdValid(secret, id, 1299), true);
  assert.equal(requestIdValid(secret, id, 1300), false);
  assert.equal(requestIdValid(Buffer.alloc(32, 2), id, 1000), false);
  assert.equal(requestIdValid(secret, id.replace(/^\d+/, '9999'), 1000), false);
  assert.equal(requestIdValid(secret, undefined, 1000), false);
});

test('preflight refuses another agent wallet and unsponsored payments', () => {
  const file = bundleFile();
  const bundle = buildBundle({ genesis: TESTNET_GENESIS, owner: hexOf(OWNER), deviceKey: device.pub, epoch: 3n, issuedAt: BigInt(T0), expiresAt: BigInt(T0 + 3600), totalBudget: 500_000n },
    [{ agentId: 'researcher', wallet: hexOf(WALLET), badge: 7n, dailyCap: 150_000n, perPaymentCap: 120_000n, walletCap: 100_000n, autoCap: 50_000n, supervisedCap: 100_000n, payees: [{ address: hexOf(SELLER), label: 'S' }] }]);
  assert.ok(file.leaves.length);
  const base = {
    requirements: { scheme: 'exact', network: NETWORK, asset: 'CCD', amount: '50000', payTo: addr(SELLER), maxTimeoutSeconds: 180, extra: { feePayer: addr(SPONSOR), requestId: 'r' } },
    envelope: bundle.envelope, leaf: bundle.leaves[0]!, wallet: hexOf(WALLET), network: NETWORK, now: T0, spent: 0n, balance: 100_000n,
  } as const;
  assert.equal(preflight(base), 'ok');
  assert.equal(preflight({ ...base, wallet: hexOf(0x66) }), 'wallet_not_in_leaf');
  assert.equal(preflight({ ...base, requirements: { ...base.requirements, extra: { ...base.requirements.extra, feePayer: addr(WALLET) } } }), 'unsponsored_payment');
  assert.equal(preflight({ ...base, requirements: { ...base.requirements, asset: 'EURR' } }), 'unsupported_requirement');
  assert.equal(preflight({ ...base, requirements: { ...base.requirements, network: 'ccd:9dd9ca4d19e9393877d2c44b70f89acb' } }), 'unsupported_requirement');
  assert.equal(preflight({ ...base, requirements: { ...base.requirements, amount: '-1' } }), 'unsupported_requirement');
  assert.equal(preflight({ ...base, spent: 100_001n }), 'daily_cap');
});

test('hostile seller: an unrelated failed hash never releases a paid reservation', async () => {
  const { w, agent } = await world();
  const fake = 'ee'.repeat(32);
  w.chain.set(fake, { state: 'failed' });
  w.forge = (res) => (res.status === 402 ? res : new Response(JSON.stringify({ error: 'settlement_failed', transaction: fake }), { status: 402 }));
  await refused(agent.buy(w.url), 'seller', 'settlement_failed');
  assert.equal(w.settles, 1); // really paid
  for (let i = 0; i < 3; i++) await assert.rejects(agent.buy(w.url), PurchaseRefused);
  assert.deepEqual(w.agentStore.read().records.map((r) => r.status), ['open']);
  w.now += 121; w.finalizedTime += 122;
  await assert.rejects(agent.buy(w.url), PurchaseRefused);
  assert.deepEqual(w.agentStore.read().records.map((r) => r.status), ['settled']); // still counted
});

test('hostile seller: an old payment is not accepted as a new receipt', async () => {
  const { w, agent } = await world();
  const { encodePaymentRequiredHeader, encodePaymentResponseHeader, decodePaymentRequiredHeader } = await import('@x402/core/http');
  const first = await agent.buy(w.url);
  const receipt = (transaction: string) => (res: Response): Response => (res.headers.get('payment-required') ? res
    : new Response('{"report":"stale"}', { status: 200, headers: { 'payment-response': encodePaymentResponseHeader({ success: true, network: NETWORK, transaction, payer: addr(WALLET) }) } }));
  w.forge = receipt(first.transaction); // same sender, payee and amount
  await refused(agent.buy(w.url), 'seller', 'receipt_not_on_chain');
  // Same memo-bound content under a hash already counted is refused as well.
  const open = w.agentStore.read().records[1]!;
  const old = w.chain.get(first.transaction) as Extract<TransferOutcome, { state: 'finalized' }>;
  w.chain.set(first.transaction, { ...old, memo: createHash('sha256').update(`boop:request:v1|${open.requestId}`).digest('hex') });
  await refused(agent.buy(w.url), 'seller', 'receipt_not_on_chain');

  // A seller handing out an earlier request id cannot obtain a second signature for it.
  const other = await world();
  await other.agent.buy(other.w.url);
  const usedId = other.w.agentStore.read().records[0]!.requestId;
  other.w.forge = (res) => {
    const header = res.headers.get('payment-required');
    if (!header) return res;
    const required = decodePaymentRequiredHeader(header);
    required.accepts[0]!.extra.requestId = usedId;
    return new Response('{}', { status: 402, headers: { 'payment-required': encodePaymentRequiredHeader(required) } });
  };
  await refused(other.agent.buy(other.w.url), 'agent', 'request_reused');
  assert.equal(other.w.agentStore.read().records.length, 1);
});

test('price above the unattended cap: one device-approved owner payment, delivered once', async () => {
  const { w, agent, supervisor } = await world({ price: '100000', device: [] });
  const bought = await agent.buy(w.url);
  assert.equal((bought.body as { report: string }).report, 'data');
  assert.equal(w.settles, 1);
  assert.equal(w.ownerNonce, 12n);
  assert.equal(w.nonce, 1n); // the agent wallet paid nothing
  assert.equal(supervisor.records()[0]!.status, 'confirmed');

  const over = await world({ price: '120001', device: [] });
  await refused(over.agent.buy(over.w.url), 'agent', 'amount_over_cap');
  const alone = await world({ price: '100000' }); // no supervisor
  await refused(alone.agent.buy(alone.w.url), 'agent', 'amount_over_cap');
  assert.equal(over.w.deviceAsked.length + alone.w.deviceAsked.length, 0);
});

test('unlisted payee: never paid alone; with the device, one owner payment after its decision', async () => {
  // Below the unattended cap, but the payee is not in the leaf.
  const { w, agent, supervisor } = await world({ payTo: 0x77, device: [] });
  const bought = await agent.buy(w.url);
  assert.equal((bought.body as { report: string }).report, 'data');
  assert.equal(w.settles, 1);
  assert.equal(w.ownerNonce, 12n);
  assert.equal(w.nonce, 1n); // the agent wallet signed no transfer
  assert.equal(supervisor.records()[0]!.newPayee, true);
  assert.equal(supervisor.records()[0]!.status, 'confirmed');
  assert.equal(w.deviceAsked.length, 1);

  const declined = await world({ payTo: 0x77, device: [{ state: 'declined' }] });
  await assert.rejects(declined.agent.buy(declined.w.url), (e: unknown) => e instanceof PurchaseRefused && e.by === 'owner' && e.reason === 'declined');
  assert.equal(declined.w.settles, 0);
  // The owner account and the agent's own wallet are never a new payee.
  for (const payTo of [OWNER, WALLET]) {
    const self = await world({ payTo, device: [] });
    await refused(self.agent.buy(self.w.url), 'agent', 'payee_not_allowed');
    assert.equal(self.w.deviceAsked.length, 0);
  }
});

test('a veto buys nothing and is not retried as the same request', async () => {
  const { w, agent } = await world({ price: '100000', device: [{ state: 'vetoed' }] });
  await assert.rejects(agent.buy(w.url), (e: unknown) => e instanceof PurchaseRefused && e.by === 'owner' && e.reason === 'vetoed');
  assert.equal(w.settles, 0);
  assert.equal(w.ownerNonce, 11n);
  assert.deepEqual(w.agentStore.read().records.map((r) => r.status), ['dropped']);
  const offline = await world({ price: '100000', device: [] });
  offline.w.deviceOnline = false;
  await assert.rejects(offline.agent.buy(offline.w.url), (e: unknown) => e instanceof PurchaseRefused && e.reason === 'refused:device_offline');
  offline.w.deviceOnline = true;
  assert.equal(offline.w.deviceAsked.length, 0);
});

test('lost answers never become a second owner payment', async () => {
  // Supervisor answer lost: the agent asks for the same request again.
  const a = await world({ price: '100000', device: [] });
  a.w.supervisorDown = true;
  await assert.rejects(a.agent.buy(a.w.url), (e: unknown) => e instanceof PurchaseRefused && e.reason === 'supervisor_unreachable');
  await assert.rejects(a.agent.buy('http://127.0.0.1:1/other'), (e: unknown) => e instanceof PurchaseRefused && e.reason === 'earlier_payment_unresolved');
  a.w.supervisorDown = false;
  assert.equal((await a.agent.buy(a.w.url)).resumed, true);
  assert.equal(a.w.deviceAsked.length, 1);
  assert.equal(a.w.settles, 1);
  // Seller answer lost after settlement: the same payment is redelivered.
  const b = await world({ price: '100000', device: [] });
  b.w.dropResponse = 1;
  await refused(b.agent.buy(b.w.url), 'seller', 'no_response');
  assert.equal((await b.agent.buy(b.w.url)).resumed, true);
  assert.equal(b.w.deviceAsked.length, 1);
  assert.equal(b.w.settles, 1);
});

test('a payment buys only the service it was made for', async () => {
  const cheap = await world({ price: '20000' });
  cheap.w.landOnSettle = false; // left unresolved, then lands
  await refused(cheap.agent.buy(cheap.w.url), 'seller', 'settlement_unknown');
  const record = cheap.w.agentStore.read().records[0]!;
  cheap.land(record.payment);
  const { encodePaymentSignatureHeader } = await import('@x402/core/http');
  const permission = Buffer.from(JSON.stringify((await import('../src/bundle-file.js')).presentFor(cheap.w.file, 'researcher'))).toString('base64');
  for (const [price, path] of [['50000', '/dear'], ['20000', '/other']] as const) {
    const dear = await world({ price, path, file: cheap.w.file, sellerStore: cheap.w.sellerStore, chain: cheap.w.chain });
    const moved = structuredClone(record.payment);
    moved.accepted.amount = price;
    const r = await fetch(dear.w.url, { headers: { 'PAYMENT-SIGNATURE': encodePaymentSignatureHeader(moved), 'BOOP-PERMISSION': permission } });
    assert.equal(`${r.status}:${((await r.json()) as { error?: string }).error}`, '409:payment_already_used');
  }
  assert.equal((await cheap.agent.buy(cheap.w.url)).resumed, true);
});
