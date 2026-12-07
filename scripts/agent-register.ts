// Agent identity on CIS-8004 testnet. Dry run by default; each step submits only
// with --submit CODE from its own dry run. Owner key: A.signkey.
//   mint                              mint a badge to the owner account
//   card TOKEN AGENT OUT.json         write the Agent Card file to host
//   uri TOKEN HTTPS_URL               anchor the hosted card's URL and hash
//   wallet TOKEN AGENT                bind the agent wallet (signed by its key)
//   check TOKEN AGENT                 seller-side identity check, plus the registry MCP server's check_badge
import { writeFileSync } from 'node:fs';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import {
  AccountAddress, AccountTransactionType, BlockHash, buildBasicAccountSigner, CcdAmount, ContractAddress, Energy, isKnown, Parameter,
  ReceiveName, signTransaction, TransactionExpiry, TransactionHash, type AccountTransaction,
} from '@concordium/web-sdk';
import {
  cardHash, checkBadge, createRegistryChecker, encodeRegister, encodeSetAgentUri, encodeSetAgentWallet, fetchAgentCard, readBadge, readWalletNonce, REGISTRY, REGISTRY_INDEX,
  tokenIdFromRegistered, walletProofBytes,
} from '../packages/concordium/src/agent-badge.js';
import { accountHex, OWNER_ACCOUNT } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { agentConfig, loadConfig, readSignKey } from '../packages/concordium/src/config.js';
import { TESTNET_GENESIS } from '../packages/concordium/src/network.js';

const args = process.argv.slice(2);
const submitAt = args.indexOf('--submit');
const code = submitAt < 0 ? undefined : args[submitAt + 1];
const [step, tokenText, ...rest] = submitAt < 0 ? args : args.slice(0, submitAt);
const MAX_ENERGY = 30_000n;

async function main(): Promise<void> {
  const node = await connectTestnet();
  const config = loadConfig();
  const owner = AccountAddress.fromBase58(OWNER_ACCOUNT);
  const tokenId = step === 'mint' ? 0n : BigInt(tokenText ?? '');
  const last = async () => (await node.getConsensusStatus()).lastFinalizedBlock;

  if (step === 'card') {
    const [agentId = '', out = ''] = rest;
    if (!out) throw new Error('Usage: card TOKEN AGENT OUT.json');
    if (!Object.hasOwn(config.agents, agentId)) throw new Error('Unknown agent');
    const card = {
      name: `Boop ${agentId}`, description: 'Testnet demo agent whose spending is limited by a Boop hardware-signed daily permission.',
      version: '0.1.0', active: true,
      registrations: [{ agentId: Number(tokenId), agentRegistry: `ccd:${TESTNET_GENESIS.slice(0, 32)}:${REGISTRY_INDEX}.0` }],
      ownerAccount: OWNER_ACCOUNT, // The paying wallet is read from the registry, not from this file.
    };
    const bytes = Buffer.from(`${JSON.stringify(card, null, 2)}\n`);
    writeFileSync(out, bytes);
    console.log(JSON.stringify({ out, sha256: cardHash(bytes) }));
    return;
  }
  if (step === 'check') {
    const { wallet } = agentConfig(config, rest[0] ?? '');
    const record = await readBadge(node, tokenId, await last());
    const result = await checkBadge(record, { owner: accountHex(OWNER_ACCOUNT), wallet: accountHex(wallet) }, fetchAgentCard);
    const registryMcp = await createRegistryChecker()(tokenId); // Concordium's Agent Registry MCP server, check_badge
    console.log(JSON.stringify({ result, registryMcp, record: record && { ...record, tokenId: record.tokenId.toString() } }, null, 2));
    if (result !== 'ok' || registryMcp === 'registry_badge_invalid') process.exitCode = 1;
    return;
  }

  let method: string, parameter: Buffer, review: Record<string, unknown>;
  if (step === 'mint') {
    method = 'register'; parameter = encodeRegister(); review = { mintTo: OWNER_ACCOUNT };
  } else {
    const record = await readBadge(node, tokenId, await last());
    if (!record || record.revoked || record.owner !== accountHex(OWNER_ACCOUNT)) throw new Error('Badge is missing, revoked or not owned by this account');
    if (step === 'uri') {
      const uri = rest[0] ?? '';
      const hash = cardHash(await fetchAgentCard(uri)); // Hash what is really served.
      const result = await checkBadge({ ...record, uri, cardHash: hash }, { owner: record.owner, wallet: record.wallet! }, fetchAgentCard);
      if (result !== 'ok') throw new Error(`Hosted card fails its own check: ${result}`);
      method = 'setAgentURI'; parameter = encodeSetAgentUri(tokenId, uri, hash); review = { tokenId: tokenId.toString(), uri, cardHash: hash };
    } else if (step === 'wallet') {
      const { wallet, keyFile } = agentConfig(config, rest[0] ?? '');
      const proof = { tokenId, owner: record.owner, wallet: accountHex(wallet), nonce: await readWalletNonce(node, tokenId, await last()) };
      // Rounded so that the reviewed dry run and the submission agree.
      const deadlineMs = (BigInt(Date.now()) / 1_800_000n + 2n) * 1_800_000n;
      const seed = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(readSignKey(keyFile), 'hex')]);
      const signature = sign(null, walletProofBytes({ ...proof, deadlineMs }), createPrivateKey({ key: seed, format: 'der', type: 'pkcs8' })).toString('hex');
      method = 'setAgentWallet'; parameter = encodeSetAgentWallet({ tokenId, wallet: proof.wallet, deadlineMs, signature });
      review = { tokenId: tokenId.toString(), wallet, deadlineMs: deadlineMs.toString() };
    } else throw new Error('Steps: mint | card | uri | wallet | check');
  }

  const name = ReceiveName.fromString(`CIS-8004.${method}`);
  const dry = await node.invokeContract({ invoker: owner, contract: REGISTRY, method: name, parameter: Parameter.fromHexString(parameter.toString('hex')), energy: Energy.create(MAX_ENERGY) }, await last());
  const confirmation = createHash('sha256').update(method).update(parameter).digest('hex').slice(0, 8);
  console.error(JSON.stringify({ method, ...review, signer: OWNER_ACCOUNT, simulated: dry.tag, usedEnergy: dry.usedEnergy.value.toString(), confirmation }, null, 2));
  if (dry.tag !== 'success') throw new Error('Simulation failed; not submitting');
  if (submitAt < 0) { console.log(`Dry run only. To submit: --submit ${confirmation}`); return; }
  if (code !== confirmation) throw new Error('Confirmation code does not match; rerun the dry run');

  const next = await node.getNextAccountNonce(owner);
  if (!next.allFinal) throw new Error('Owner account has an unfinalized transaction');
  const transaction: AccountTransaction = {
    type: AccountTransactionType.Update,
    header: { sender: owner, nonce: next.nonce, expiry: TransactionExpiry.fromEpochSeconds(BigInt(Math.floor(Date.now() / 1000) + 300)) },
    payload: { amount: CcdAmount.zero(), address: ContractAddress.create(REGISTRY_INDEX, 0), receiveName: name, message: Parameter.fromHexString(parameter.toString('hex')), maxContractExecutionEnergy: Energy.create(MAX_ENERGY) },
  };
  const hash = await node.sendAccountTransaction(transaction, await signTransaction(transaction, buildBasicAccountSigner(readSignKey('A.signkey'))));
  const transactionHash = TransactionHash.toHexString(hash);
  console.error(`Submitted ${transactionHash}; waiting for finalization`);
  const outcome = await node.waitForTransactionFinalization(hash, 120_000);
  const summary = outcome.summary;
  if (summary?.type !== 'accountTransaction' || !('transactionType' in summary) || summary.transactionType !== 'update') throw new Error('Transaction failed on chain');
  let minted: string | undefined;
  for (const event of summary.events) {
    if (!isKnown(event) || !('events' in event)) continue;
    for (const raw of event.events) minted ??= tokenIdFromRegistered(Buffer.from(raw.buffer))?.toString();
  }
  console.log(JSON.stringify({ method, ...review, ...(step === 'mint' ? { mintedTokenId: minted } : {}), transactionHash, block: BlockHash.toHexString(outcome.blockHash) }, null, 2));
}
main().then(() => process.exit(process.exitCode ?? 0), (error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
