import { readFileSync } from 'node:fs';
import { AccountAddress, CcdAmount, SequenceNumber, TransactionExpiry } from '@concordium/web-sdk';
import { AccountTransactionV1, Transaction } from '@concordium/web-sdk/transactions';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import type { PaymentPayload, PaymentRequired } from '@x402/core/types';
import { CONCORDIUM_TESTNET_CAIP2, getExplorerTxUrl } from '@x402/concordium';
import { accountHex, OWNER_ACCOUNT, presentFor, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { loadConfig } from '../packages/concordium/src/config.js';
import { toJsonSafe } from '../packages/concordium/src/x402-payment.js';
import { DEVICE_KEY_INDEX, startDevice } from './device.js';

// One owner payment to the running seller (npm run seller), approved on the
// ESP32: the sender signature comes only from the device after a physical press
// and the host never holds the device account's payment key.
const [port, bundlePath, agentId] = process.argv.slice(2);
if (!port || !bundlePath || !agentId) throw new Error('Usage: npm run x402:pay -- /dev/cu.YOUR_PORT docs/evidence/BUNDLE.json AGENT_ID');
const bundleFile = JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile;
const permission = presentFor(bundleFile, agentId);
const url = loadConfig().service;
const node = await connectTestnet();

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

  const sender = AccountAddress.fromBase58(OWNER_ACCOUNT);
  const nonce = (await node.getNextAccountNonce(sender)).nonce;
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 120);
  const signable = Transaction.transfer({ toAddress: AccountAddress.fromBase58(accepted.payTo), amount: CcdAmount.fromMicroCcd(BigInt(accepted.amount)) })
    .addMetadata({ sender, nonce: SequenceNumber.create(nonce.value), expiry: TransactionExpiry.fromEpochSeconds(expiry) })
    .addSponsor(AccountAddress.fromBase58(String(accepted.extra.feePayer)))
    .build();
  if (signable.version !== 1) throw new Error('Expected V1 sponsored transaction');
  const digest = Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(signable)));
  const command = ['pay', agentId, accountHex(OWNER_ACCOUNT), accountHex(String(accepted.extra.feePayer)), accountHex(accepted.payTo), accepted.amount, nonce.value.toString(), expiry.toString()].join(' ');
  device = startDevice(port!, command, {
    digest: digest.toString('hex'), recipient: accepted.payTo, sponsor: String(accepted.extra.feePayer),
    prompt: `OLED shows PAY ${Number(accepted.amount) / 1e6} CCD, By: ${agentId}, Fee 0`,
  });
  const signature = await device.signature;
  signedByDevice = true;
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
  Object.assign(evidence, { paidStatus: paid.status, body: JSON.parse(body), settlement, agentId, bundleEpoch: bundleFile.epoch, bundleCommitment: bundleFile.commitment.transactionHash, });
  if (paid.status !== 200 || !settlement?.success) throw new Error(`Paid request failed: ${paid.status} ${body}`);
  evidence.explorer = getExplorerTxUrl(CONCORDIUM_TESTNET_CAIP2, settlement.transaction);
  evidence.ccdscan = `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${settlement.transaction}`;
  await device.report('paid', settlement.transaction);
  console.log(JSON.stringify(evidence, null, 2));
  process.exit(0);
} catch (error) {
  if (device && signedByDevice) await device.report('failed').catch(() => undefined);
  console.log(JSON.stringify({ ...evidence, error: error instanceof Error ? error.message : String(error) }, null, 2));
  process.exit(1);
}
