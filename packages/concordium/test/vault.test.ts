import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, test } from 'node:test';
import { AccountAddress, ContractAddress, type AccountInfo } from '@concordium/web-sdk';
import { bundleSignDigest, buildBundle, commitmentData, encodeEnvelope, envelopeHash } from '../../protocol/src/bundle.js';
import { createAgent, PurchaseRefused, type PurchaseState } from '../src/agent-client.js';
import { cardHash } from '../src/agent-badge.js';
import { bundleLeaves, type BundleFile } from '../src/bundle-file.js';
import type { TransferOutcome } from '../src/chain.js';
import { memoryStore } from '../src/json-store.js';
import { TESTNET_GENESIS } from '../src/network.js';
import { createSeller, emptySellerState, type SellerState } from '../src/seller.js';
import {
  adminMessage, decodeEvent, decodePay, decodeView, encodeActivate, encodeAdmin, encodePay, vaultError, vaultWire, type PayParams,
} from '../src/vault.js';

const addr = (byte: number) => AccountAddress.toBase58(AccountAddress.fromBuffer(new Uint8Array(32).fill(byte).buffer));
const hexOf = (byte: number) => Buffer.alloc(32, byte).toString('hex');

test('parameters use the contract layout', () => {
  const params: PayParams = { leaf: 'aabb', index: 1, proof: [hexOf(1), hexOf(2)], payee: addr(3), amount: 50_000n, request: hexOf(4) };
  const bytes = encodePay(params);
  // u32 LE leaf length | leaf | index | u32 LE proof count | steps | payee | u64 LE amount | request
  assert.equal(bytes.subarray(0, 7).toString('hex'), '02000000aabb01');
  assert.equal(bytes.subarray(7, 11).toString('hex'), '02000000');
  assert.equal(bytes.subarray(11 + 64 + 32, 11 + 64 + 40).toString('hex'), '50c3000000000000');
  assert.deepEqual(decodePay(bytes), params);
  assert.equal(decodePay(Buffer.concat([bytes, Buffer.from([0])])), undefined);
  assert.equal(encodeActivate('ab'.repeat(175), 'cd'.repeat(64)).subarray(0, 4).toString('hex'), 'af000000');
  assert.equal(encodeAdmin({ action: 1, nonce: 2n, expiry: 3n, signature: '00'.repeat(64) }).subarray(0, 17).toString('hex'), '01020000000000000003000000' + '00000000');
  assert.throws(() => encodeActivate('ab'.repeat(174), 'cd'.repeat(64)));
});

test('admin message is big-endian and bound to the vault address', () => {
  const m = adminMessage(ContractAddress.create(13267n, 0n), 1, 5n, 1_800_000_000n);
  assert.equal(m.toString('hex'), Buffer.from('boop:vault:v1').toString('hex') + '00000000000033d3' + '0000000000000000' + '01' + '0000000000000005' + '000000006b49d200');
});

test('view and events decode', () => {
  const owner = Buffer.alloc(32, 1);
  const view = Buffer.concat([
    owner, Buffer.alloc(32, 2), Buffer.from([1]), Buffer.from('0300000000000000', 'hex'), Buffer.from('40420f0000000000', 'hex'),
    Buffer.from([1]), ...[5n, 10n, 20n, 500n].map((n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; }), Buffer.from([2]), Buffer.alloc(32, 9),
    Buffer.from('0500000000000000', 'hex'), Buffer.from('e803000000000000', 'hex'),
    Buffer.from('01000000', 'hex'), Buffer.from('0a000000', 'hex'), Buffer.from('researcher'), Buffer.from('0500000000000000', 'hex'), Buffer.from('e803000000000000', 'hex'),
  ]);
  const v = decodeView(view);
  assert.equal(v.paused, true);
  assert.equal(v.adminNonce, 3n);
  assert.equal(v.balance, 1_000_000n);
  assert.deepEqual(v.permission, { epoch: 5n, issuedAt: 10n, expiresAt: 20n, totalBudget: 500n, leafCount: 2, root: hexOf(9) });
  assert.deepEqual(v.agents, [{ agent: 'researcher', epoch: 5n, amount: 1000n }]);
  const paid = Buffer.concat([Buffer.from([2]), Buffer.from('0500000000000000', 'hex'), Buffer.from('03000000', 'hex'), Buffer.from('abc'), Buffer.alloc(32, 3), Buffer.from('50c3000000000000', 'hex'), Buffer.alloc(32, 4)]);
  assert.deepEqual(decodeEvent(paid), { type: 'paid', epoch: 5n, agent: 'abc', payee: addr(3), amount: 50_000n, request: hexOf(4) });
  assert.equal(vaultError(-4), 'paused');
  assert.equal(vaultError(-25), 'transfer_failed');
});

// Agent and seller over real HTTP; the vault and chain are stand-ins.
const NETWORK = `ccd:${TESTNET_GENESIS.slice(0, 32)}` as const;
const OWNER = 0x11, WALLET = 0x55, SELLER = 0x33, SPONSOR = 0x44;
const T0 = 1_800_000_000;
const VAULT = ContractAddress.create(13267n, 0n);
const CARD = Buffer.from(JSON.stringify({ name: 'researcher', registrations: [{ agentId: 7, agentRegistry: `${NETWORK}:12802.0` }] }));
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const devicePub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const ownerAccount = {
  accountAddress: AccountAddress.fromBase58(addr(OWNER)), accountThreshold: 1,
  accountCredentials: { 0: { value: { contents: { credentialPublicKeys: { threshold: 1, keys: { 1: { schemeId: 'Ed25519', verifyKey: devicePub } } } } } } },
} as unknown as Pick<AccountInfo, 'accountThreshold' | 'accountCredentials' | 'accountAddress'>;

function bundleFile(): BundleFile {
  const bundle = buildBundle({ genesis: TESTNET_GENESIS, owner: hexOf(OWNER), deviceKey: devicePub, epoch: 3n, issuedAt: BigInt(T0), expiresAt: BigInt(T0 + 3600), totalBudget: 500_000n }, [{
    agentId: 'researcher', wallet: hexOf(WALLET), badge: 7n, dailyCap: 150_000n, perPaymentCap: 120_000n, walletCap: 100_000n, autoCap: 50_000n,
    supervisedCap: 0n, payees: [{ address: hexOf(SELLER), label: 'Boop demo API' }],
  }]);
  const envelope = encodeEnvelope(bundle.envelope);
  return {
    envelope: envelope.toString('hex'), envelopeHash: envelopeHash(envelope), signature: sign(null, bundleSignDigest(hexOf(OWNER), envelope), privateKey).toString('hex'),
    epoch: '3', issuedAt: String(T0), expiresAt: String(T0 + 3600), leaves: bundleLeaves(bundle), agents: [],
    commitment: { transactionHash: 'c0'.repeat(32), blockHash: '', data: commitmentData(envelope).toString('hex') },
  };
}

const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

async function world(options: { agentVault?: ContractAddress.Type } = {}) {
  const file = bundleFile();
  const w = {
    paused: false, vaultBalance: 1_000_000n, walletBalance: 0n, nonce: 4n, settles: 0, sellerPaused: false,
    chain: new Map<string, TransferOutcome>(), decisions: [] as Record<string, unknown>[], url: '', agentAsked: 0,
  };
  const vaultVerdict = (paused: boolean) => (paused ? { ok: false as const, reason: 'paused' } : { ok: true as const, energy: 6_000n });
  const hashOf = (signed: unknown) => createHash('sha256').update(JSON.stringify(signed)).digest('hex');
  const handle = createSeller({
    path: '/report', description: 'test', secret: Buffer.alloc(32, 9), now: () => T0 + 60, store: memoryStore<SellerState>(emptySellerState()),
    requirements: { scheme: 'exact', network: NETWORK, asset: 'CCD', amount: '50000', payTo: addr(SELLER), maxTimeoutSeconds: 180, extra: { feePayer: addr(SPONSOR) } },
    deliver: (agentId, transaction) => ({ report: 'data', agentId, transaction }),
    facilitator: { verify: async () => assert.fail('a vault payment must not reach the transfer facilitator'), settle: async () => assert.fail('facilitator') },
    transactionHash: async () => assert.fail('facilitator hash'),
    vault: {
      address: VAULT,
      verify: async (signed) => (w.sellerPaused ? { isValid: false, invalidReason: 'vault_paused' } : { isValid: true, payer: vaultWire(signed)!.header.sender }),
      transactionHash: async (signed) => hashOf(signed),
      settle: async (signed) => {
        w.settles++;
        const v = vaultWire(signed)!;
        w.chain.set(hashOf(signed), { state: 'finalized', sender: v.header.sender, recipient: v.params.payee, amount: v.params.amount.toString(), memo: v.params.request });
        w.vaultBalance -= v.params.amount;
        w.nonce++;
        return { success: true, network: NETWORK, transaction: hashOf(signed), payer: v.header.sender };
      },
    },
    outcome: async (hash) => w.chain.get(hash) ?? { state: 'absent' },
    ownerAccount: async () => ownerAccount, commitment: async () => true,
    badge: async () => ({ tokenId: 7n, owner: hexOf(OWNER), wallet: hexOf(WALLET), uri: 'https://x.io/a', cardHash: cardHash(CARD), revoked: false }),
    fetchCard: async () => CARD, onDecision: (d) => w.decisions.push(d),
  });
  const server = createServer((req, res) => { handle(req, res).catch(() => res.writeHead(500).end('{}')); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  w.url = `http://127.0.0.1:${(server.address() as { port: number }).port}/report`;
  const agent = createAgent({
    agentId: 'researcher', wallet: addr(WALLET), signKey: '77'.repeat(32), bundle: file, network: NETWORK, store: memoryStore<PurchaseState>({ records: [] }),
    now: () => T0 + 60, fetch,
    vault: {
      address: options.agentVault ?? VAULT, balance: async () => w.vaultBalance,
      simulate: async () => { w.agentAsked++; return vaultVerdict(w.paused); },
    },
    chain: {
      ownerAccount: async () => ownerAccount, commitment: async () => true,
      wallet: async () => ({ balance: w.walletBalance, nonce: w.nonce }), outcome: async (hash) => w.chain.get(hash) ?? { state: 'absent' },
      finalizedTime: async () => T0 + 60, finalizedNonce: async () => w.nonce,
    },
  });
  return { w, agent };
}

async function refused(promise: Promise<unknown>, by: string, reason: string) {
  await assert.rejects(promise, (e: unknown) => { assert.ok(e instanceof PurchaseRefused, String(e)); assert.equal(`${e.by}:${e.reason}`, `${by}:${reason}`); return true; });
}

test('an agent with an empty wallet pays from the vault', async () => {
  const { w, agent } = await world();
  const bought = await agent.buy(w.url);
  assert.equal(bought.amount, '50000');
  assert.deepEqual((bought.body as { report: string }).report, 'data');
  assert.equal(w.settles, 1);
  assert.equal(w.vaultBalance, 950_000n);
  assert.equal(w.walletBalance, 0n);
  assert.equal(w.decisions.at(-1)?.decision, 'delivered');
});

test('a paused vault stops the agent before it signs', async () => {
  const { w, agent } = await world();
  w.paused = true;
  await refused(agent.buy(w.url), 'vault', 'paused');
  assert.equal(w.settles, 0);
});

test('the seller re-checks the vault and refuses a payment it would reject', async () => {
  const { w, agent } = await world();
  w.sellerPaused = true; // paused after the agent asked
  await refused(agent.buy(w.url), 'seller', 'vault_paused');
  assert.equal(w.settles, 0);
});

test('the seller accepts only its own vault', async () => {
  const { w, agent } = await world({ agentVault: ContractAddress.create(99n, 0n) });
  await refused(agent.buy(w.url), 'seller', 'bad_vault_payment');
  assert.equal(w.settles, 0);
});
