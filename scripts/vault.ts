// The Boop vault on testnet (contracts/vault).
//   npm run vault -- deploy                       deploy the module and create the vault (sponsor key B pays)
//   npm run vault -- status                       what the vault holds and allows now
//   npm run vault -- deposit CCD [--submit]       owner account (key A) adds CCD for agents
//   npm run vault -- activate FILE|URL [--submit] today's board-signed permission (sponsor key B pays the fee)
//   npm run vault -- admin pause|resume|recall NONCE EXPIRY SIGNATURE [--submit]
//                                                 submit a board-signed admin message (the board normally does this)
// Every step that writes is simulated first and runs only with --submit.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  AccountAddress, AccountTransactionType, buildBasicAccountSigner, CcdAmount, ContractAddress, ContractName, Energy, ModuleReference,
  Parameter, ReceiveName, signTransaction, TransactionExpiry, TransactionHash, TransactionSummaryType, type AccountTransaction,
  type AccountTransactionInput,
} from '@concordium/web-sdk';
import { DEVICE_KEY, OWNER_ACCOUNT, type BundleFile } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { TESTNET_GENESIS } from '../packages/concordium/src/network.js';
import {
  ACTION, encodeActivate, encodeAdmin, encodeInit, readVault, simulate, VAULT_CONTRACT, vaultAddress, vaultEvents, type AdminAction,
} from '../packages/concordium/src/vault.js';

const MODULE_FILE = 'contracts/vault/concordium-out/module.wasm.v1';
const CONFIG_FILE = 'config/testnet.json';
const args = process.argv.slice(2);
const submit = args.includes('--submit');
const [step, ...rest] = args.filter((a) => a !== '--submit');
const ccd = (micro: bigint) => `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')} CCD`;
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

async function main() {
  const node = await connectTestnet();
  const config = loadConfig() as ReturnType<typeof loadConfig> & { vault?: { index: string; subindex: string; module: string } };

  async function send(signer: 'A.signkey' | 'B.signkey', sender: string, type: AccountTransactionType, payload: AccountTransactionInput) {
    const from = AccountAddress.fromBase58(sender);
    const next = await node.getNextAccountNonce(from);
    if (!next.allFinal) throw new Error(`${sender} has an unfinalized transaction`);
    const transaction: AccountTransaction = {
      type, payload,
      header: { sender: from, nonce: next.nonce, expiry: TransactionExpiry.fromEpochSeconds(BigInt(Math.floor(Date.now() / 1000) + 300)) },
    };
    const hash = await node.sendAccountTransaction(transaction, await signTransaction(transaction, buildBasicAccountSigner(readSignKey(signer))));
    console.error(`Submitted ${TransactionHash.toHexString(hash)}; waiting for finalization`);
    const outcome = await node.waitForTransactionFinalization(hash, 180_000);
    const summary = outcome.summary;
    if (summary?.type !== TransactionSummaryType.AccountTransaction || !('transactionType' in summary) || summary.transactionType === 'failed') {
      throw new Error(`Rejected on chain: ${json((summary as { rejectReason?: unknown }).rejectReason ?? summary)}`);
    }
    return { hash: TransactionHash.toHexString(hash), summary };
  }

  if (step === 'deploy') {
    if (config.vault) throw new Error(`A vault is already configured (${config.vault.index}); remove it from ${CONFIG_FILE} to create another`);
    const source = readFileSync(MODULE_FILE);
    // The module reference is SHA256 of the versioned module (version, length, Wasm), i.e. the whole file.
    const moduleRef = ModuleReference.fromBuffer(Uint8Array.from(createHash('sha256').update(source).digest()).buffer);
    const init = encodeInit({ owner: OWNER_ACCOUNT, deviceKey: DEVICE_KEY, credential: 0, keyIndex: 1, genesis: TESTNET_GENESIS });
    console.error(json({ module: ModuleReference.toHexString(moduleRef), bytes: source.length, owner: OWNER_ACCOUNT, deviceKey: DEVICE_KEY, payer: config.sponsor }));
    if (!submit) { console.log('Dry run only. To deploy and create the vault: --submit'); return; }
    let deployed = true;
    try { await node.getModuleSource(moduleRef); } catch { deployed = false; }
    if (!deployed) {
      const d = await send('B.signkey', config.sponsor, AccountTransactionType.DeployModule, { source: Uint8Array.from(source) });
      console.error(`Module deployed in ${d.hash}`);
    }
    const created = await send('B.signkey', config.sponsor, AccountTransactionType.InitContract, {
      amount: CcdAmount.zero(), moduleRef, initName: ContractName.fromString(VAULT_CONTRACT),
      param: Parameter.fromBuffer(Uint8Array.from(init).buffer), maxContractExecutionEnergy: Energy.create(10_000n),
    } as AccountTransactionInput);
    const s = created.summary as { contractInitialized?: { address: ContractAddress.Type } };
    const address = s.contractInitialized?.address;
    if (!address) throw new Error('No contract address in the init outcome');
    const file = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
    file.vault = { index: address.index.toString(), subindex: address.subindex.toString(), module: ModuleReference.toHexString(moduleRef), initTransaction: created.hash };
    writeFileSync(CONFIG_FILE, `${JSON.stringify(file, null, 2)}\n`);
    console.log(json({ vault: file.vault }));
    return;
  }

  if (!config.vault) throw new Error('No vault configured; run: npm run vault -- deploy');
  const vault = vaultAddress(config.vault);
  const vaultName = `<${vault.index},${vault.subindex}>`;

  if (step === 'status') {
    const v = await readVault(node, vault);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const p = v.permission;
    console.log(json({
      vault: vaultName, owner: v.owner, boardKey: v.deviceKey, paused: v.paused, balance: ccd(v.balance), adminNonce: v.adminNonce,
      permission: p ? {
        epoch: p.epoch, agents: p.leafCount, expires: new Date(Number(p.expiresAt) * 1000).toISOString(), active: now < p.expiresAt,
        budget: ccd(p.totalBudget), spent: ccd(v.total.epoch === p.epoch ? v.total.amount : 0n),
      } : 'none',
      agents: v.agents.map((a) => ({ agent: a.agent, epoch: a.epoch, spent: ccd(a.amount) })),
    }));
    return;
  }

  if (step === 'deposit') {
    const [amountText] = rest;
    if (!amountText || !/^\d+(\.\d{1,6})?$/.test(amountText)) throw new Error('Usage: npm run vault -- deposit CCD [--submit]');
    const micro = CcdAmount.fromCcd(amountText).microCcdAmount;
    const dry = await simulate(node, vault, OWNER_ACCOUNT, 'deposit', Buffer.alloc(0), micro);
    console.error(json({ vault: vaultName, from: OWNER_ACCOUNT, amount: ccd(micro), simulated: dry }));
    if (!dry.ok) throw new Error('Simulation failed; not submitting');
    if (!submit) { console.log('Dry run only. To deposit: --submit'); return; }
    const r = await send('A.signkey', OWNER_ACCOUNT, AccountTransactionType.Update, {
      amount: CcdAmount.fromMicroCcd(micro), address: vault, receiveName: ReceiveName.fromString(`${VAULT_CONTRACT}.deposit`),
      message: Parameter.empty(), maxContractExecutionEnergy: Energy.create(5_000n),
    } as AccountTransactionInput);
    console.log(json({ deposited: ccd(micro), transaction: r.hash, balance: ccd((await readVault(node, vault)).balance) }));
    return;
  }

  if (step === 'activate') {
    const [source] = rest;
    if (!source) throw new Error('Usage: npm run vault -- activate BUNDLE.json|http://boop.local/bundle.json [--submit]');
    const bundle = (/^https?:\/\//.test(source)
      ? await (await fetch(source, { signal: AbortSignal.timeout(10_000) })).json()
      : JSON.parse(readFileSync(source, 'utf8'))) as BundleFile;
    const parameter = encodeActivate(bundle.envelope, bundle.signature);
    const dry = await simulate(node, vault, config.sponsor, 'activate', parameter);
    console.error(json({ vault: vaultName, epoch: bundle.epoch, expires: new Date(Number(bundle.expiresAt) * 1000).toISOString(), simulated: dry }));
    if (!dry.ok) throw new Error(`The vault refuses this permission: ${dry.reason}`);
    if (!submit) { console.log('Dry run only. To activate: --submit'); return; }
    const r = await send('B.signkey', config.sponsor, AccountTransactionType.Update, {
      amount: CcdAmount.zero(), address: vault, receiveName: ReceiveName.fromString(`${VAULT_CONTRACT}.activate`),
      message: Parameter.fromBuffer(Uint8Array.from(parameter).buffer), maxContractExecutionEnergy: Energy.create(dry.energy * 2n + 2_000n),
    } as AccountTransactionInput);
    console.log(json({ activated: bundle.epoch, transaction: r.hash, events: vaultEvents((r.summary as { events?: unknown[] }).events ?? [], vault) }));
    return;
  }

  if (step === 'admin') {
    const [action, nonce, expiry, signature] = rest as [AdminAction, string, string, string];
    if (!(action in ACTION) || !/^\d+$/.test(nonce ?? '') || !/^\d+$/.test(expiry ?? '') || !/^[0-9a-f]{128}$/.test(signature ?? '')) {
      throw new Error('Usage: npm run vault -- admin pause|resume|recall NONCE EXPIRY SIGNATURE [--submit]');
    }
    const parameter = encodeAdmin({ action: ACTION[action], nonce: BigInt(nonce), expiry: BigInt(expiry), signature });
    const dry = await simulate(node, vault, config.sponsor, 'admin', parameter);
    console.error(json({ vault: vaultName, action, nonce, simulated: dry }));
    if (!dry.ok) throw new Error(`The vault refuses this message: ${dry.reason}`);
    if (!submit) { console.log('Dry run only. To submit: --submit'); return; }
    const r = await send('B.signkey', config.sponsor, AccountTransactionType.Update, {
      amount: CcdAmount.zero(), address: vault, receiveName: ReceiveName.fromString(`${VAULT_CONTRACT}.admin`),
      message: Parameter.fromBuffer(Uint8Array.from(parameter).buffer), maxContractExecutionEnergy: Energy.create(dry.energy * 2n + 2_000n),
    } as AccountTransactionInput);
    console.log(json({ action, transaction: r.hash, events: vaultEvents((r.summary as { events?: unknown[] }).events ?? [], vault) }));
    return;
  }
  throw new Error('Steps: deploy | status | deposit CCD | activate FILE|URL | admin ACTION NONCE EXPIRY SIGNATURE (add --submit to write)');
}

main().then(() => process.exit(process.exitCode ?? 0), (error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
