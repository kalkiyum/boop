// Testnet rehearsal of the vault without the board: a second instance of the
// same module whose "owner" is the sponsor account and whose "board key" is
// that account's own key (credential 0, key 0), signed here in software. It
// exercises the real chain: check_account_signature, a sponsored vault.pay
// from the agent wallet, refusals, pause, resume and recall. It proves the
// contract on testnet, not the board: the real vault (config/testnet.json)
// only takes the board's signature.
//   npx tsx scripts/vault-rehearsal.ts            dry run (prints the plan)
//   npx tsx scripts/vault-rehearsal.ts --submit   run it on testnet
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  AccountAddress, AccountTransactionType, buildBasicAccountSigner, CcdAmount, ContractAddress, ContractName, Energy, ModuleReference,
  Parameter, ReceiveName, signTransaction, TransactionExpiry, TransactionHash, TransactionSummaryType, type AccountTransaction,
  type AccountTransactionInput,
} from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import { bundleSignDigest, buildBundle, encodeEnvelope, merkleProof } from '../packages/protocol/src/bundle.js';
import { accountHex, OWNER_ACCOUNT } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { TESTNET_GENESIS } from '../packages/concordium/src/network.js';
import {
  ACTION, accountMessageDigest, adminMessage, buildVaultPay, encodeActivate, encodeAdmin, encodeInit, encodePay, readVault, simulate,
  VAULT_CONTRACT, vaultEvents, vaultPaymentOutcome, type PayParams,
} from '../packages/concordium/src/vault.js';

const submit = process.argv.includes('--submit');
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2);
const config = loadConfig() as ReturnType<typeof loadConfig> & { vault?: { module: string } };
const OWNER = config.sponsor; // stands in for the owner in this rehearsal
const AGENT = config.agents.researcher!.wallet;
const PAYEE = OWNER_ACCOUNT; // any account the leaf lists
const ownerSeed = readSignKey(config.sponsorKeyFile);
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(ownerSeed, 'hex')]), format: 'der', type: 'pkcs8' });
const ownerKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const softwareSign = (digest: Buffer) => sign(null, digest, privateKey).toString('hex');

async function main() {
  if (!config.vault) throw new Error('Deploy the vault module first: npm run vault -- deploy');
  const node = await connectTestnet();
  const log: Record<string, unknown>[] = [];
  const step = (name: string, data: Record<string, unknown>) => { log.push({ step: name, ...data }); console.error(json({ step: name, ...data })); };

  async function send(type: AccountTransactionType, payload: AccountTransactionInput) {
    const from = AccountAddress.fromBase58(OWNER);
    const next = await node.getNextAccountNonce(from);
    if (!next.allFinal) throw new Error('Sponsor account has an unfinalized transaction');
    const tx: AccountTransaction = { type, payload, header: { sender: from, nonce: next.nonce, expiry: TransactionExpiry.fromEpochSeconds(BigInt(Math.floor(Date.now() / 1000) + 300)) } };
    const hash = await node.sendAccountTransaction(tx, await signTransaction(tx, buildBasicAccountSigner(ownerSeed)));
    const outcome = await node.waitForTransactionFinalization(hash, 180_000);
    const s = outcome.summary;
    if (s?.type !== TransactionSummaryType.AccountTransaction || !('transactionType' in s) || s.transactionType === 'failed') throw new Error(`Rejected: ${json(s)}`);
    return { transaction: TransactionHash.toHexString(hash), summary: s as unknown as { events?: unknown[]; contractInitialized?: { address: ContractAddress.Type } } };
  }
  const update = (vault: ContractAddress.Type, entry: string, parameter: Buffer, amount = 0n) => send(AccountTransactionType.Update, {
    amount: CcdAmount.fromMicroCcd(amount), address: vault, receiveName: ReceiveName.fromString(`${VAULT_CONTRACT}.${entry}`),
    message: Parameter.fromBuffer(Uint8Array.from(parameter).buffer), maxContractExecutionEnergy: Energy.create(30_000n),
  } as AccountTransactionInput);

  const now = Math.floor(Date.now() / 1000);
  const bundle = buildBundle({
    genesis: TESTNET_GENESIS, owner: accountHex(OWNER), deviceKey: ownerKey, epoch: 1n, issuedAt: BigInt(now - 60), expiresAt: BigInt(now + 3 * 3600),
    totalBudget: 200_000n,
  }, [{
    agentId: 'researcher', wallet: accountHex(AGENT), badge: 1632n, dailyCap: 150_000n, perPaymentCap: 100_000n, walletCap: 100_000n,
    autoCap: 50_000n, supervisedCap: 0n, payees: [{ address: accountHex(PAYEE), label: 'Rehearsal payee' }],
  }]);
  const envelope = encodeEnvelope(bundle.envelope);
  const envelopeSignature = softwareSign(bundleSignDigest(accountHex(OWNER), envelope));
  const pay = (micro: bigint, tag: string): PayParams => ({
    leaf: bundle.leafBytes[0]!.toString('hex'), index: 0, proof: merkleProof(bundle.leafBytes, 0), payee: PAYEE, amount: micro,
    request: createHash('sha256').update(`boop:rehearsal:${now}:${tag}`).digest('hex'),
  });
  console.error(json({ plan: 'rehearsal vault: owner and board key = sponsor account (software)', owner: OWNER, boardKey: ownerKey, agent: AGENT, payee: PAYEE, module: config.vault.module }));
  if (!submit) { console.log('Dry run only. To run on testnet: --submit'); return; }

  const created = await send(AccountTransactionType.InitContract, {
    amount: CcdAmount.zero(), moduleRef: ModuleReference.fromHexString(config.vault.module), initName: ContractName.fromString(VAULT_CONTRACT),
    param: Parameter.fromBuffer(Uint8Array.from(encodeInit({ owner: OWNER, deviceKey: ownerKey, credential: 0, keyIndex: 0, genesis: TESTNET_GENESIS })).buffer),
    maxContractExecutionEnergy: Energy.create(10_000n),
  } as AccountTransactionInput);
  const vault = created.summary.contractInitialized!.address;
  step('created', { vault: `<${vault.index},${vault.subindex}>`, transaction: created.transaction });

  const refused = async (name: string, params: PayParams, expected: string) => {
    const r = await simulate(node, vault, AGENT, 'pay', encodePay(params));
    if (r.ok || r.reason !== expected) throw new Error(`${name}: expected ${expected}, got ${json(r)}`);
    step(name, { refusedBy: 'vault', reason: r.reason });
  };
  await refused('pay before any permission', pay(10_000n, 'early'), 'no_permission');
  const deposit = await update(vault, 'deposit', Buffer.alloc(0), 300_000n);
  step('deposit', { amount: '0.3 CCD', transaction: deposit.transaction });
  const activated = await update(vault, 'activate', encodeActivate(envelope.toString('hex'), envelopeSignature));
  step('activate', { epoch: 1, transaction: activated.transaction, events: vaultEvents(activated.summary.events ?? [], vault) });

  const agentBefore = (await node.getAccountInfo(AccountAddress.fromBase58(AGENT))).accountAmount.microCcdAmount;
  const payeeBefore = (await node.getAccountInfo(AccountAddress.fromBase58(PAYEE))).accountAmount.microCcdAmount;
  const agentPays = async (params: PayParams) => {
    const nonce = (await node.getNextAccountNonce(AccountAddress.fromBase58(AGENT))).nonce.value;
    const signable = buildVaultPay({ vault, sender: AGENT, sponsor: OWNER, nonce, expiry: Math.floor(Date.now() / 1000) + 120, params });
    const signed = await Transaction.sign(signable, buildBasicAccountSigner(readSignKey(config.agents.researcher!.keyFile)));
    const sponsored = await Transaction.sponsor(signed as never, buildBasicAccountSigner(ownerSeed));
    const hash = await node.sendTransaction(Transaction.finalize(sponsored));
    const outcome = await node.waitForTransactionFinalization(hash, 180_000);
    return { transaction: TransactionHash.toHexString(hash), outcome: vaultPaymentOutcome(outcome.summary, vault) };
  };
  const paid = await agentPays(pay(50_000n, 'first'));
  if (paid.outcome.state !== 'finalized') throw new Error(`Payment failed: ${json(paid)}`);
  const agentAfter = (await node.getAccountInfo(AccountAddress.fromBase58(AGENT))).accountAmount.microCcdAmount;
  const payeeAfter = (await node.getAccountInfo(AccountAddress.fromBase58(PAYEE))).accountAmount.microCcdAmount;
  step('agent pays 0.05 CCD from the vault (sponsored)', {
    transaction: paid.transaction, outcome: paid.outcome, agentBalanceChange: (agentAfter - agentBefore).toString(), payeeBalanceChange: (payeeAfter - payeeBefore).toString(),
  });

  await refused('over the auto cap', pay(50_001n, 'big'), 'amount_over_cap');
  await refused('payee not listed', { ...pay(1_000n, 'other'), payee: OWNER }, 'payee_not_allowed');
  const forged = { ...pay(1_000n, 'forged') };
  forged.leaf = forged.leaf.slice(0, -2) + (forged.leaf.endsWith('00') ? '01' : '00');
  await refused('leaf edited by the agent', forged, 'bad_proof');

  const admin = async (action: keyof typeof ACTION, nonce: bigint) => {
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 600);
    const signature = softwareSign(accountMessageDigest(OWNER, adminMessage(vault, ACTION[action], nonce, expiry)));
    const r = await update(vault, 'admin', encodeAdmin({ action: ACTION[action], nonce, expiry, signature }));
    step(action, { nonce, transaction: r.transaction, events: vaultEvents(r.summary.events ?? [], vault) });
  };
  await admin('pause', 1n);
  await refused('pay while paused', pay(10_000n, 'paused'), 'paused');
  const replay = await simulate(node, vault, OWNER, 'admin', encodeAdmin({
    action: ACTION.resume, nonce: 1n, expiry: BigInt(now + 600), signature: softwareSign(accountMessageDigest(OWNER, adminMessage(vault, ACTION.resume, 1n, BigInt(now + 600)))),
  }));
  step('resume with a used nonce', { refusedBy: 'vault', reason: replay.ok ? 'ACCEPTED (unexpected)' : replay.reason });
  const wrongKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 7)]), format: 'der', type: 'pkcs8' });
  const forgedResume = await simulate(node, vault, OWNER, 'admin', encodeAdmin({
    action: ACTION.resume, nonce: 2n, expiry: BigInt(now + 600), signature: sign(null, accountMessageDigest(OWNER, adminMessage(vault, ACTION.resume, 2n, BigInt(now + 600))), wrongKey).toString('hex'),
  }));
  step('resume signed by another key', { refusedBy: 'vault', reason: forgedResume.ok ? 'ACCEPTED (unexpected)' : forgedResume.reason });
  await admin('resume', 2n);
  const again = await agentPays(pay(30_000n, 'second'));
  step('agent pays 0.03 CCD after resume', { transaction: again.transaction, outcome: again.outcome });
  await refused('over the agent budget for the day', pay(30_000n, 'third'), 'over_agent_budget');
  const beforeRecall = (await readVault(node, vault)).balance;
  await admin('recall', 3n);
  const view = await readVault(node, vault);
  step('after recall', { recalled: beforeRecall.toString(), vaultBalance: view.balance.toString(), paused: view.paused, spent: view.agents });

  const out = `docs/evidence/${new Date().toLocaleDateString('en-CA')}-vault-rehearsal.json`;
  writeFileSync(out, `${json({ note: 'Rehearsal: owner and board key are the sponsor account, signed in software. Proves the contract on testnet, not the board.', module: config.vault.module, vault: `<${vault.index},${vault.subindex}>`, steps: log })}\n`);
  console.log(`Rehearsal passed; evidence in ${out}`);
}
main().then(() => process.exit(0), (error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
