import { readFileSync } from 'node:fs';
import { AccountAddress } from '@concordium/web-sdk';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import { createAgent, type Agent, type PurchaseState } from './agent-client.js';
import { OWNER_ACCOUNT, type BundleFile } from './bundle-file.js';
import { connectTestnet, finalizedTime, transferOutcome } from './chain.js';
import { checkCommitment } from './commitment.js';
import { agentConfig, loadConfig, readSignKey, type Config } from './config.js';
import { jsonStore } from './json-store.js';
import { httpSupervisor } from './supervisor-http.js';
import { readVault, simulate, encodePay, vaultAddress } from './vault.js';

/** The agent's wallet client against live testnet, holding only its own wallet key. */
export async function liveAgent(agentId: string, bundlePath: string): Promise<{ agent: Agent; config: Config }> {
  const config = loadConfig();
  const own = agentConfig(config, agentId);
  const node = await connectTestnet();
  const address = AccountAddress.fromBase58(own.wallet);
  // An agent set to pay from the vault never spends its own balance unattended.
  const vault = own.payFrom === 'vault' ? (config.vault ? vaultAddress(config.vault) : undefined) : undefined;
  if (own.payFrom === 'vault' && !vault) throw new Error(`Agent ${agentId} pays from the vault, but no vault is configured`);
  const finalized = async (account: AccountAddress.Type) => node.getAccountInfo(account, (await node.getConsensusStatus()).lastFinalizedBlock);
  const agent = createAgent({
    agentId, wallet: own.wallet, signKey: readSignKey(own.keyFile), network: CONCORDIUM_TESTNET_CAIP2,
    bundle: JSON.parse(readFileSync(bundlePath, 'utf8')) as BundleFile,
    store: jsonStore<PurchaseState>(`.boop-state/purchases-${agentId}.json`, () => ({ records: [] })),
    now: () => Math.floor(Date.now() / 1000), fetch, supervisor: httpSupervisor(config.supervisor), owner: OWNER_ACCOUNT,
    ...(vault ? {
      vault: {
        address: vault,
        balance: async () => (await readVault(node, vault)).balance,
        simulate: (sender: string, params: Parameters<typeof encodePay>[0]) => simulate(node, vault, sender, 'pay', encodePay(params)),
      },
    } : {}),
    chain: {
      ownerAccount: () => finalized(AccountAddress.fromBase58(OWNER_ACCOUNT)),
      commitment: (hash, data) => checkCommitment(node, hash, data),
      wallet: async () => {
        const [info, next] = await Promise.all([finalized(address), node.getNextAccountNonce(address)]);
        // Another payment in flight would make both the balance and the nonce a guess.
        if (!next.allFinal) throw new Error('Agent wallet has an unfinalized transaction');
        return { balance: info.accountAvailableBalance.microCcdAmount, nonce: next.nonce.value };
      },
      outcome: (hash) => transferOutcome(node, hash, vault),
      finalizedTime: () => finalizedTime(node),
      finalizedNonce: async (payer) => (await finalized(payer === 'owner' ? AccountAddress.fromBase58(OWNER_ACCOUNT) : address)).accountNonce.value,
    },
  });
  return { agent, config };
}
