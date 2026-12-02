import { randomBytes } from 'node:crypto';
import { AccountAddress } from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import { CONCORDIUM_TESTNET_CAIP2, toConcordiumFacilitatorSigner } from '@x402/concordium';
import { ExactConcordiumScheme as FacilitatorScheme } from '@x402/concordium/exact/facilitator';
import { fetchAgentCard, readBadge } from './agent-badge.js';
import { connectTestnet, transferOutcome } from './chain.js';
import { checkCommitment } from './commitment.js';
import type { Config } from './config.js';
import { jsonStore } from './json-store.js';
import { TESTNET_GENESIS, TESTNET_HOST, TESTNET_PORT } from './network.js';
import { createSeller, emptySellerState, type SellerDeps, type SellerState } from './seller.js';

/** The paid service on live testnet. Its only key is the fee sponsor's. */
export async function liveSeller(config: Config, sponsorKey: string, deliver: SellerDeps['deliver'], onDecision: SellerDeps['onDecision']) {
  if (CONCORDIUM_TESTNET_CAIP2 !== `ccd:${TESTNET_GENESIS.slice(0, 32)}`) throw new Error('x402 testnet id mismatch');
  const node = await connectTestnet();
  const signer = toConcordiumFacilitatorSigner(config.sponsor, sponsorKey, {
    host: TESTNET_HOST, port: TESTNET_PORT, useTls: true, network: CONCORDIUM_TESTNET_CAIP2,
  });
  const facilitator = new FacilitatorScheme({ signer, requireFinalization: true, finalizationTimeoutMs: 90_000, maxExpiryOffsetSeconds: 300 });
  if (facilitator.getExtra(CONCORDIUM_TESTNET_CAIP2)?.feePayer !== config.sponsor) throw new Error('Facilitator fee payer not configured');
  const last = async () => (await node.getConsensusStatus()).lastFinalizedBlock;
  return createSeller({
    path: new URL(config.service).pathname, description: 'Boop demo data report',
    requirements: {
      scheme: 'exact', network: CONCORDIUM_TESTNET_CAIP2, asset: 'CCD', amount: config.priceMicroCCD, payTo: config.payTo,
      maxTimeoutSeconds: 180, extra: { feePayer: config.sponsor },
    },
    secret: randomBytes(32), // Requests issued before a restart expire; recorded payments still redeliver.
    now: () => Math.floor(Date.now() / 1000),
    store: jsonStore<SellerState>('.boop-state/seller.json', emptySellerState),
    deliver, facilitator, ...(onDecision ? { onDecision } : {}),
    transactionHash: async (payload) => {
      const signed = (payload.payload as { signedTransaction: unknown }).signedTransaction;
      const sponsored = await signer.addSponsorSignature(signed as never);
      const finalized = Transaction.finalize(Transaction.signableFromJSON(sponsored as never));
      return Buffer.from(Transaction.getAccountTransactionHash(finalized)).toString('hex');
    },
    outcome: (hash) => transferOutcome(node, hash),
    ownerAccount: async (owner) => node.getAccountInfo(AccountAddress.fromBuffer(Uint8Array.from(Buffer.from(owner, 'hex')).buffer), await last()),
    commitment: (hash, data) => checkCommitment(node, hash, data),
    badge: async (tokenId) => readBadge(node, tokenId, await last()),
    fetchCard: fetchAgentCard,
  });
}
