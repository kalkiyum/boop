// Top up one agent wallet to its bundle cap: npm run agent:topup -- PORT BUNDLE.json AGENT [--plan]
// The device signs (after a press) and pays only the wallet it reviewed.
import { readFileSync } from 'node:fs';
import { AccountAddress, CcdAmount, SequenceNumber, TransactionExpiry } from '@concordium/web-sdk';
import { AccountTransactionV1, Transaction } from '@concordium/web-sdk/transactions';
import { CONCORDIUM_TESTNET_CAIP2, toConcordiumFacilitatorSigner } from '@x402/concordium';
import { accountHex, OWNER_ACCOUNT, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet, finalizedTime, transferOutcome } from '../packages/concordium/src/chain.js';
import { agentConfig, loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { planTopUp, reconcile, type FundingRecord, type FundingState } from '../packages/concordium/src/funding.js';
import { jsonStore } from '../packages/concordium/src/json-store.js';
import { TESTNET_HOST, TESTNET_PORT } from '../packages/concordium/src/network.js';
import { toJsonSafe } from '../packages/concordium/src/x402-payment.js';
import { DEVICE_KEY_INDEX, startDevice } from './device.js';

const [port, bundlePath, agentId, flag] = process.argv.slice(2);
if (!port || !bundlePath || !agentId || (flag && flag !== '--plan')) throw new Error('Usage: npm run agent:topup -- /dev/cu.PORT BUNDLE.json AGENT_ID [--plan]');

async function main(): Promise<void> {
  const config = loadConfig();
  const bundle = JSON.parse(readFileSync(bundlePath!, 'utf8')) as BundleFile;
  const leaf = bundle.agents.find((a) => a.agentId === agentId);
  const { wallet } = agentConfig(config, agentId!);
  if (!leaf || leaf.wallet !== accountHex(wallet)) throw new Error('Configured wallet is not the one in the bundle leaf');
  const node = await connectTestnet();
  const signer = toConcordiumFacilitatorSigner(config.sponsor, readSignKey(config.sponsorKeyFile), {
    host: TESTNET_HOST, port: TESTNET_PORT, useTls: true, network: CONCORDIUM_TESTNET_CAIP2,
  });
  const store = jsonStore<FundingState>('.boop-state/funding.json', () => ({ records: [] }));
  const submit = async (record: FundingRecord) => { await signer.submitTransaction(record.signedTransaction as never); };
  const chain = { outcome: (hash: string) => transferOutcome(node, hash), finalizedTime: () => finalizedTime(node), submit };
  if (await reconcile(store, agentId!, chain) === 'pending') throw new Error('An earlier top-up is unresolved; run again once the chain settles it');

  // Read after reconciliation, so a finalized earlier top-up is included.
  const last = (await node.getConsensusStatus()).lastFinalizedBlock;
  const balance = (await node.getAccountInfo(AccountAddress.fromBase58(wallet), last)).accountAvailableBalance.microCcdAmount;
  const walletCap = BigInt(leaf.walletCap);
  const amount = planTopUp({ walletCap, balance, pendingIn: 0n });
  console.error(JSON.stringify({ agentId, wallet, walletCap: leaf.walletCap, finalizedBalance: balance.toString(), topUp: amount.toString() }));
  if (amount === 0n || flag === '--plan') { console.log(JSON.stringify({ agentId, topUp: amount.toString(), submitted: false })); return; }

  const now = Math.floor(Date.now() / 1000);
  const expiry = now + 180;
  if (BigInt(expiry) > BigInt(bundle.expiresAt)) throw new Error('Bundle has expired or ends too soon');
  const sender = AccountAddress.fromBase58(OWNER_ACCOUNT);
  const next = await node.getNextAccountNonce(sender);
  if (!next.allFinal) throw new Error('Owner account has an unfinalized transaction');
  const signable = Transaction.transfer({ toAddress: AccountAddress.fromBase58(wallet), amount: CcdAmount.fromMicroCcd(amount) })
    .addMetadata({ sender, nonce: SequenceNumber.create(next.nonce.value), expiry: TransactionExpiry.fromEpochSeconds(BigInt(expiry)) })
    .addSponsor(AccountAddress.fromBase58(config.sponsor)).build();
  if (signable.version !== 1) throw new Error('Expected V1 sponsored transaction');
  const digest = Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(signable))).toString('hex');
  const state = store.read();
  const record: FundingRecord = {
    id: `${bundle.epoch}:${agentId}:${state.records.filter((r) => r.agentId === agentId && r.epoch === bundle.epoch).length + 1}`,
    agentId: agentId!, epoch: bundle.epoch, wallet, amount: amount.toString(), nonce: next.nonce.value.toString(), expiry, digest, status: 'prepared',
  };
  state.records.push(record);
  store.write(state); // Before the device can sign it.
  const save = () => store.write(state);

  const device = startDevice(port!, ['fund', agentId, accountHex(OWNER_ACCOUNT), accountHex(config.sponsor), record.amount, record.nonce, expiry].join(' '),
    { digest, recipient: wallet, sponsor: config.sponsor, prompt: `OLED shows FUND ${Number(amount) / 1e6} CCD, To: agent wallet, Of: ${agentId}, Fee 0` });
  const signature = await device.signature;
  try {
    const signed = Transaction.addSignature(signable, { 0: { [DEVICE_KEY_INDEX]: signature } });
    const sponsored = await signer.addSponsorSignature(toJsonSafe(Transaction.toJSON(signed)) as never);
    const final = Transaction.finalize(Transaction.signableFromJSON(sponsored as never));
    record.signedTransaction = toJsonSafe(sponsored);
    record.transaction = Buffer.from(Transaction.getAccountTransactionHash(final)).toString('hex');
    record.status = 'signed';
    save(); // Exact bytes and hash, before submission.
    await submit(record);
    await signer.waitForFinalization(record.transaction, 90_000);
    if (await reconcile(store, agentId!, chain) !== 'clear') throw new Error('Top-up not final yet; run again to reconcile');
    const done = store.read().records.find((r) => r.id === record.id)!;
    if (done.status !== 'finalized') throw new Error(`Top-up ended ${done.status}`);
    await device.report('paid', record.transaction);
    const after = (await node.getAccountInfo(AccountAddress.fromBase58(wallet), (await node.getConsensusStatus()).lastFinalizedBlock)).accountAvailableBalance.microCcdAmount;
    console.log(JSON.stringify({
      id: record.id, agentId, wallet, amount: record.amount, walletCap: leaf.walletCap, balanceBefore: balance.toString(), balanceAfter: after.toString(),
      nonce: record.nonce, expiry, signDigest: digest, deviceSignature: signature, transaction: record.transaction, status: done.status,
      explorer: `https://ccdexplorer.io/testnet/transaction/${record.transaction}`,
    }, null, 2));
  } catch (error) {
    await device.report('failed').catch(() => undefined);
    throw error;
  }
}
main().then(() => process.exit(0), (error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
