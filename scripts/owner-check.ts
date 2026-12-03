// Read-only: finalized nonce and balance of the owner account and the agent wallet.
import { AccountAddress } from '@concordium/web-sdk';
import { OWNER_ACCOUNT } from '../packages/concordium/src/bundle-file.js';
import { connectTestnet } from '../packages/concordium/src/chain.js';
import { loadConfig } from '../packages/concordium/src/config.js';

const node = await connectTestnet();
const last = (await node.getConsensusStatus()).lastFinalizedBlock;
const read = async (address: string) => {
  const info = await node.getAccountInfo(AccountAddress.fromBase58(address), last);
  return { address, nextNonce: info.accountNonce.value.toString(), microCCD: info.accountAmount.microCcdAmount.toString() };
};
console.log(JSON.stringify({ at: new Date().toISOString(), finalizedBlock: last.toString(), owner: await read(OWNER_ACCOUNT), researcher: await read(loadConfig().agents.researcher!.wallet) }));
process.exit(0);
