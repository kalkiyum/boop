import { spawn } from 'node:child_process';
import { createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { AccountAddress, CcdAmount, SequenceNumber, TransactionExpiry } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { AccountTransactionV1, Transaction } from '@concordium/web-sdk/transactions';
import {
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
  encodePaymentSignatureHeader,
} from '@x402/core/http';
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from '@x402/core/types';
import { CONCORDIUM_TESTNET_CAIP2, getExplorerTxUrl, toConcordiumFacilitatorSigner } from '@x402/concordium';
import { ExactConcordiumScheme as FacilitatorScheme } from '@x402/concordium/exact/facilitator';
import { assertTestnet, TESTNET_GENESIS, TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';
import { BlockHash } from '@concordium/web-sdk';
import { commitmentData } from '../packages/protocol/src/bundle.js';
import { accountHex, OWNER_ACCOUNT, presentFor, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { checkPaymentScope, PermissionRejected, verifyPresentedPermission, type PresentedPermission } from '../packages/concordium/src/bundle-verify.js';
import { checkCommitment } from '../packages/concordium/src/commitment.js';

// One real x402 paid request on Concordium testnet:
//   local facilitator (fee sponsor)  <-  local paid resource  <-  client
// The client's sender signature comes only from the ESP32 after a physical
// press; the host never holds the device account's payment key. The agent also
// presents its leaf of the device-signed daily bundle, which the resource
// checks (signature against the owner's chain keys, proof, expiry, epoch,
// on-chain commitment, payment scope) before asking the facilitator to settle.
const DEVICE_ACCOUNT = OWNER_ACCOUNT;
const DEVICE_KEY = 'fce2d0b9d839fa546826d8ed5ac01d4b31b6253e06948c02c66182d4715bc466';
const DEVICE_KEY_INDEX = 1;
const SPONSOR_ACCOUNT = '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj';
const PAY_TO = SPONSOR_ACCOUNT;
const PRICE_MICROCCD = '50000'; // 0.05 test CCD
const SELLER_STATE = '.seller-state.json'; // Highest bundle epoch seen; not committed.

const [port, bundlePath, agentId] = process.argv.slice(2);
if (!port || !bundlePath || !agentId) throw new Error('Usage: npm run x402:pay -- /dev/cu.YOUR_PORT docs/evidence/BUNDLE.json AGENT_ID');
const bundleFile = JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile;
const permission = presentFor(bundleFile, agentId);
if (CONCORDIUM_TESTNET_CAIP2 !== `ccd:${TESTNET_GENESIS.slice(0, 32)}`) throw new Error('x402 testnet id mismatch');

const node = new ConcordiumGRPCNodeClient(TESTNET_HOST, TESTNET_PORT, credentials.createSsl(), { timeout: 15000 });
assertTestnet(BlockHash.toHexString((await node.getConsensusStatus()).genesisBlock));

// ---- Facilitator (fee sponsor) ----
const sponsorKey = readFileSync(`${homedir()}/boop-secrets/B.signkey`, 'utf8').trim();
const facilitator = new FacilitatorScheme({
  signer: toConcordiumFacilitatorSigner(SPONSOR_ACCOUNT, sponsorKey, {
    host: TESTNET_HOST, port: TESTNET_PORT, useTls: true, network: CONCORDIUM_TESTNET_CAIP2,
  }),
  requireFinalization: true,
  finalizationTimeoutMs: 90_000,
  maxExpiryOffsetSeconds: 300,
});
const feePayer = facilitator.getExtra(CONCORDIUM_TESTNET_CAIP2)?.feePayer;
if (feePayer !== SPONSOR_ACCOUNT) throw new Error('Facilitator fee payer not configured');

// ---- Paid resource ----
const requirements: PaymentRequirements = {
  scheme: 'exact', network: CONCORDIUM_TESTNET_CAIP2, asset: 'CCD',
  amount: PRICE_MICROCCD, payTo: PAY_TO, maxTimeoutSeconds: 180, extra: { feePayer },
};
const settled = new Set<string>();
async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' || req.url !== '/report') { res.writeHead(404).end(); return; }
  const resource = { url: `http://${req.headers.host}/report`, description: 'Boop demo data report', mimeType: 'application/json' };
  const header = req.headers['payment-signature'];
  if (typeof header !== 'string') {
    const required: PaymentRequired = { x402Version: 2, resource, accepts: [requirements] };
    res.writeHead(402, { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader(required) }).end('{"error":"payment required"}');
    return;
  }
  const payload = decodePaymentSignatureHeader(header) as PaymentPayload;
  if (JSON.stringify(payload.accepted) !== JSON.stringify(requirements)) {
    res.writeHead(402).end('{"error":"requirements mismatch"}'); return;
  }
  const scope = await checkPermission(req.headers['boop-permission'], payload);
  if (scope !== 'ok') { res.writeHead(403).end(JSON.stringify({ error: scope })); return; }
  const verification = await facilitator.verify(payload, requirements);
  if (!verification.isValid) {
    res.writeHead(402).end(JSON.stringify({ error: verification.invalidReason, message: verification.invalidMessage })); return;
  }
  const settlement = await facilitator.settle(payload, requirements);
  if (!settlement.success || settled.has(settlement.transaction)) {
    res.writeHead(402).end(JSON.stringify({ error: settlement.errorReason ?? 'duplicate_settlement', settlement })); return;
  }
  settled.add(settlement.transaction);
  res.writeHead(200, { 'Content-Type': 'application/json', 'PAYMENT-RESPONSE': encodePaymentResponseHeader(settlement) })
    .end(JSON.stringify({ report: 'Boop paid data: hello from the testnet', paidBy: settlement.payer, transaction: settlement.transaction }));
}
// Seller-side Boop permission check, all from the seller's own view: its
// clock, its highest seen epoch, and finalized chain state.
const sellerChecks: Record<string, unknown>[] = [];
async function checkPermission(header: string | string[] | undefined, payload: PaymentPayload): Promise<string> {
  if (typeof header !== 'string' || header.length > 4096) return 'boop_permission_required';
  let presented: PresentedPermission & { commitment: string };
  try {
    presented = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
  } catch { return 'bad_permission_encoding'; }
  const state = existsSync(SELLER_STATE) ? JSON.parse(readFileSync(SELLER_STATE, 'utf8')) as { latestEpoch: string } : { latestEpoch: '0' };
  const block = (await node.getConsensusStatus()).lastFinalizedBlock;
  const ownerAccount = await node.getAccountInfo(AccountAddress.fromBase58(OWNER_ACCOUNT), block);
  try {
    if (!(await checkCommitment(node, presented.commitment, commitmentData(Buffer.from(presented.envelope, 'hex'))))) return 'commitment_missing';
    const { envelope, leaf } = await verifyPresentedPermission(presented, {
      now: BigInt(Math.floor(Date.now() / 1000)), latestEpoch: BigInt(state.latestEpoch), ownerAccount,
    });
    const tx = (payload.payload as { signedTransaction: { header: { sender: string; expiry: number }; payload: { type: string; toAddress: string; amount: string } } }).signedTransaction;
    if (tx.payload.type !== 'transfer' || tx.payload.toAddress !== PAY_TO || tx.payload.amount !== PRICE_MICROCCD) return 'payment_mismatch';
    const result = checkPaymentScope(envelope, leaf, {
      sender: accountHex(tx.header.sender), recipient: accountHex(tx.payload.toAddress), amount: BigInt(tx.payload.amount), expiry: BigInt(tx.header.expiry),
    });
    sellerChecks.push({ agentId: leaf.agentId, epoch: envelope.epoch.toString(), commitment: presented.commitment, scope: result });
    if (result === 'ok' && envelope.epoch > BigInt(state.latestEpoch)) writeFileSync(SELLER_STATE, JSON.stringify({ latestEpoch: envelope.epoch.toString() }));
    return result;
  } catch (error) {
    if (error instanceof PermissionRejected) { sellerChecks.push({ rejected: error.reason }); return error.reason; }
    throw error;
  }
}

const server = createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    res.writeHead(500).end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
  });
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('No server address');
const url = `http://127.0.0.1:${address.port}/report`;

// ---- Device-signing client ----
function hex(account: string): string {
  return Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(account))).toString('hex');
}
function verifyEd25519(publicKey: string, message: Buffer, signature: string): boolean {
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'hex')]), format: 'der', type: 'spki' });
  return verify(null, message, key, Buffer.from(signature, 'hex'));
}
function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value > Number.MAX_SAFE_INTEGER ? value.toString() : Number(value);
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSafe(v)]));
  return value;
}
// Starts the serial bridge. `signature` resolves after the physical press;
// `report` then sends the settlement outcome back for the OLED (display only).
function startDevice(command: string, expectedDigest: string) {
  const bridge = spawn('.venv/bin/python', ['scripts/serial-pay.py', port!, command], { stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise<void>((resolve) => bridge.on('close', () => resolve()));
  const signature = new Promise<string>((resolve, reject) => {
    (async () => {
      for await (const line of createInterface({ input: bridge.stdout })) {
        console.error(`device: ${line}`);
        if (line.startsWith('BOOP_PAYMENT_KEY ') && line.slice(17) !== DEVICE_KEY) throw new Error('Device payment key changed');
        if (line.startsWith('BOOP_PAY_PENDING ')) {
          const [, digest = '', recipient = '', sponsor = ''] = line.split(' ');
          if (digest !== expectedDigest) throw new Error('Device digest differs from SDK digest');
          if (recipient !== PAY_TO || sponsor !== feePayer) throw new Error('Device decoded different accounts');
          console.error(`\n>>> OLED shows PAY 0.05 CCD, To: Boop demo API, By: ${agentId}, Fee 0, ` +
            `code ${digest.slice(0, 8)}. Check it, then press the button once.\n`);
        }
        if (line.startsWith('BOOP_PAYSIG ')) {
          const [, digest, sig] = line.split(' ');
          if (digest === expectedDigest && sig) resolve(sig);
        }
      }
      throw new Error('No device signature');
    })().catch((error: unknown) => { bridge.kill(); reject(error); });
  });
  const report = async (result: 'paid' | 'failed', transaction?: string) => {
    bridge.stdin.end(`pay-result ${expectedDigest} ${result}${transaction ? ` ${transaction}` : ''}\n`);
    await closed;
  };
  return { signature, report };
}

const evidence: Record<string, unknown> = { startedAt: new Date().toISOString(), network: CONCORDIUM_TESTNET_CAIP2, resource: url };
let device: ReturnType<typeof startDevice> | undefined;
let signedByDevice = false;
try {
  const first = await fetch(url);
  const requiredHeader = first.headers.get('payment-required');
  if (first.status !== 402 || !requiredHeader) throw new Error(`Expected 402, got ${first.status}`);
  const required = decodePaymentRequiredHeader(requiredHeader) as PaymentRequired;
  const accepted = required.accepts.find((r) => r.scheme === 'exact' && r.network === CONCORDIUM_TESTNET_CAIP2 && r.asset === 'CCD');
  const leafCap = BigInt(bundleFile.agents.find((a) => a.agentId === agentId)?.perPaymentCap ?? '0');
  if (!accepted || BigInt(accepted.amount) > leafCap) throw new Error('No acceptable CCD requirement within the agent cap');
  evidence.paymentRequired = accepted;

  const sender = AccountAddress.fromBase58(DEVICE_ACCOUNT);
  const nonce = (await node.getNextAccountNonce(sender)).nonce;
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 120);
  const signable = Transaction.transfer({ toAddress: AccountAddress.fromBase58(accepted.payTo), amount: CcdAmount.fromMicroCcd(BigInt(accepted.amount)) })
    .addMetadata({ sender, nonce: SequenceNumber.create(nonce.value), expiry: TransactionExpiry.fromEpochSeconds(expiry) })
    .addSponsor(AccountAddress.fromBase58(String(accepted.extra.feePayer)))
    .build();
  if (signable.version !== 1) throw new Error('Expected V1 sponsored transaction');
  const digest = Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(signable)));
  const command = ['pay', agentId, hex(DEVICE_ACCOUNT), hex(String(accepted.extra.feePayer)), hex(accepted.payTo), accepted.amount, nonce.value.toString(), expiry.toString()].join(' ');
  device = startDevice(command, digest.toString('hex'));
  const signature = await device.signature;
  signedByDevice = true;
  if (!verifyEd25519(DEVICE_KEY, digest, signature)) throw new Error('Device signature does not verify');
  Object.assign(evidence, { nonce: nonce.value.toString(), expiry: expiry.toString(), signDigest: digest.toString('hex'), deviceSignature: signature, deviceKeyIndex: DEVICE_KEY_INDEX });

  const signed = Transaction.addSignature(signable, { 0: { [DEVICE_KEY_INDEX]: signature } });
  const payment: PaymentPayload = {
    x402Version: 2, resource: required.resource, accepted,
    payload: { signedTransaction: toJsonSafe(Transaction.toJSON(signed)) as Record<string, unknown> },
  };
  const paid = await fetch(url, { headers: {
    'PAYMENT-SIGNATURE': encodePaymentSignatureHeader(payment),
    'BOOP-PERMISSION': Buffer.from(JSON.stringify(permission)).toString('base64'),
  } });
  const body = await paid.text();
  const responseHeader = paid.headers.get('payment-response');
  const settlement = responseHeader ? decodePaymentResponseHeader(responseHeader) : undefined;
  Object.assign(evidence, { paidStatus: paid.status, body: JSON.parse(body), settlement, agentId, bundleEpoch: bundleFile.epoch, bundleCommitment: bundleFile.commitment.transactionHash, sellerChecks });
  if (paid.status !== 200 || !settlement?.success) throw new Error(`Paid request failed: ${paid.status} ${body}`);
  evidence.explorer = getExplorerTxUrl(CONCORDIUM_TESTNET_CAIP2, settlement.transaction);
  evidence.ccdscan = `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${settlement.transaction}`;
  await device.report('paid', settlement.transaction);
  console.log(JSON.stringify(evidence, null, 2));
  server.close();
  process.exit(0);
} catch (error) {
  if (device && signedByDevice) await device.report('failed').catch(() => undefined);
  console.log(JSON.stringify({ ...evidence, error: error instanceof Error ? error.message : String(error) }, null, 2));
  server.close();
  process.exit(1);
}
