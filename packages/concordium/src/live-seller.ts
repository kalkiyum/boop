import { randomBytes } from 'node:crypto';
import { AccountAddress, buildBasicAccountSigner, TransactionHash } from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import { CONCORDIUM_TESTNET_CAIP2, toConcordiumFacilitatorSigner } from '@x402/concordium';
import { ExactConcordiumScheme as FacilitatorScheme } from '@x402/concordium/exact/facilitator';
import { createRegistryChecker, fetchAgentCard, readBadge } from './agent-badge.js';
import { connectTestnet, transferOutcome } from './chain.js';
import { checkCommitment } from './commitment.js';
import type { Config } from './config.js';
import { jsonStore } from './json-store.js';
import { TESTNET_GENESIS, TESTNET_HOST, TESTNET_PORT } from './network.js';
import { encodePay, simulate, vaultAddress, vaultWire } from './vault.js';
import { blockItemHash, toJsonSafe } from './x402-payment.js';
import { createSeller, emptySellerState, type SellerDeps, type SellerState } from './seller.js';

/** The paid service on live testnet. Its only key is the fee sponsor's. */
export async function liveSeller(config: Config, sponsorKey: string, service: Config['services'][string], deliver: SellerDeps['deliver'], onDecision: SellerDeps['onDecision'], storePath = '.boop-state/seller.json') {
  if (CONCORDIUM_TESTNET_CAIP2 !== `ccd:${TESTNET_GENESIS.slice(0, 32)}`) throw new Error('x402 testnet id mismatch');
  const node = await connectTestnet();
  const signer = toConcordiumFacilitatorSigner(config.sponsor, sponsorKey, {
    host: TESTNET_HOST, port: TESTNET_PORT, useTls: true, network: CONCORDIUM_TESTNET_CAIP2,
  });
  const facilitator = new FacilitatorScheme({ signer, requireFinalization: true, finalizationTimeoutMs: 90_000, maxExpiryOffsetSeconds: 300 });
  if (facilitator.getExtra(CONCORDIUM_TESTNET_CAIP2)?.feePayer !== config.sponsor) throw new Error('Facilitator fee payer not configured');
  const last = async () => (await node.getConsensusStatus()).lastFinalizedBlock;
  const vault = config.vault ? vaultAddress(config.vault) : undefined;
  const sponsorSigner = buildBasicAccountSigner(sponsorKey);
  const sponsored = async (signed: unknown) => Transaction.sponsor(Transaction.signableFromJSON(signed as never) as never, sponsorSigner);
  const network = CONCORDIUM_TESTNET_CAIP2;
  return createSeller({
    path: new URL(service.url).pathname, description: service.description,
    requirements: {
      scheme: 'exact', network: CONCORDIUM_TESTNET_CAIP2, asset: 'CCD', amount: service.priceMicroCCD, payTo: config.payTo,
      maxTimeoutSeconds: 180, extra: { feePayer: config.sponsor },
    },
    secret: randomBytes(32), // Requests issued before a restart expire; recorded payments still redeliver.
    now: () => Math.floor(Date.now() / 1000),
    store: jsonStore<SellerState>(storePath, emptySellerState),
    deliver, facilitator, ...(onDecision ? { onDecision } : {}),
    transactionHash: async (payload) => {
      const signed = (payload.payload as { signedTransaction: unknown }).signedTransaction;
      const sponsored = await signer.addSponsorSignature(signed as never);
      return blockItemHash(sponsored);
    },
    outcome: (hash) => transferOutcome(node, hash, vault),
    ...(vault ? {
      vault: {
        address: vault,
        // The agent's signature must be valid for its account, the expiry near, and the vault must accept the call now.
        async verify(signed: unknown) {
          const w = vaultWire(signed);
          const signable = Transaction.signableFromJSON(signed as never);
          const now = Math.floor(Date.now() / 1000);
          if (!w || signable.version !== 1) return { isValid: false, invalidReason: 'bad_vault_payment' };
          if (w.header.expiry <= now || w.header.expiry > now + 300) return { isValid: false, invalidReason: 'bad_expiry', payer: w.header.sender };
          const account = AccountAddress.fromBase58(w.header.sender);
          // Only the sender's next nonce with nothing pending: a payment the sponsor pays for must be the one that runs next.
          const next = await node.getNextAccountNonce(account);
          if (!next.allFinal || next.nonce.value !== BigInt(w.header.nonce)) return { isValid: false, invalidReason: 'preflight_nonce_mismatch', payer: w.header.sender };
          const sender = await node.getAccountInfo(account, await last());
          if (!(await Transaction.verifySignature(signable, signable.signatures.sender, sender))) return { isValid: false, invalidReason: 'bad_signature', payer: w.header.sender };
          const dry = await simulate(node, vault, w.header.sender, 'pay', encodePay(w.params));
          if (!dry.ok) return { isValid: false, invalidReason: `vault_${dry.reason}`, payer: w.header.sender };
          // Too little energy would fail on chain with the sponsor paying for the attempt.
          if (w.header.energy < dry.energy + 1_000n) return { isValid: false, invalidReason: 'energy_too_low', payer: w.header.sender };
          return { isValid: true, payer: w.header.sender };
        },
        async transactionHash(signed: unknown) {
          return blockItemHash(toJsonSafe(Transaction.toJSON(await sponsored(signed))));
        },
        async settle(signed: unknown) {
          const final = Transaction.finalize(await sponsored(signed));
          const payer = vaultWire(signed)?.header.sender ?? '';
          try {
            const hash = await node.sendTransaction(final);
            await node.waitForTransactionFinalization(hash, 90_000);
            return { success: true, network, transaction: TransactionHash.toHexString(hash), payer };
          } catch (error) {
            return { success: false, network, transaction: '', payer, errorReason: error instanceof Error ? error.message : 'submit_failed' };
          }
        },
      },
    } : {}),
    ownerAccount: async (owner) => node.getAccountInfo(AccountAddress.fromBuffer(Uint8Array.from(Buffer.from(owner, 'hex')).buffer), await last()),
    commitment: (hash, data) => checkCommitment(node, hash, data),
    badge: async (tokenId) => readBadge(node, tokenId, await last()),
    fetchCard: fetchAgentCard,
    registryBadge: createRegistryChecker(),
  });
}
