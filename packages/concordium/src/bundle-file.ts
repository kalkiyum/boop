import { AccountAddress } from '@concordium/web-sdk';
import { buildBundle, merkleProof, type AgentLeaf, type Bundle } from '../../protocol/src/bundle.js';
import type { PresentedPermission } from './bundle-verify.js';
import { TESTNET_GENESIS } from './network.js';

// The enrolled ESP32 payment key and the owner account it is bound to on chain
// (credential 0, key 1, added November 27 by the owner's wallet key).
export const OWNER_ACCOUNT = '39mPWD5wMdgQNw6LCxSfHDhSSjRA9EMoQrLYHDPjCyU8ZrgVi8';
export const DEVICE_KEY = 'fce2d0b9d839fa546826d8ed5ac01d4b31b6253e06948c02c66182d4715bc466';

export function accountHex(address: string): string {
  return Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(address))).toString('hex');
}

const DECIMAL = /^(0|[1-9][0-9]{0,19})$/;
function micro(value: unknown, what: string): bigint {
  if (typeof value !== 'string' || !DECIMAL.test(value)) throw new Error(`${what} must be a decimal string`);
  return BigInt(value);
}

export interface Policy {
  epoch: number;
  lifetimeHours: number;
  totalBudgetMicroCCD: string;
  agents: {
    agentId: string; wallet: string; badge: string;
    dailyCapMicroCCD: string; perPaymentCapMicroCCD: string; walletCapMicroCCD: string;
    autoCapMicroCCD: string; supervisedCapMicroCCD: string;
    payees: { account: string; label: string }[];
  }[];
}

/** Policy file to an unsigned bundle. Agents and payees are sorted canonically. */
export function policyToBundle(policy: Policy, nowSeconds: number): Bundle {
  if (!Number.isSafeInteger(policy.epoch) || policy.epoch < 1) throw new Error('Policy epoch must be a positive integer');
  if (!Number.isInteger(policy.lifetimeHours) || policy.lifetimeHours < 1 || policy.lifetimeHours > 24) {
    throw new Error('Policy lifetime must be 1..24 hours');
  }
  const leaves: AgentLeaf[] = policy.agents.map((agent) => ({
    agentId: agent.agentId,
    wallet: accountHex(agent.wallet),
    badge: micro(agent.badge, 'badge'),
    dailyCap: micro(agent.dailyCapMicroCCD, 'dailyCapMicroCCD'),
    perPaymentCap: micro(agent.perPaymentCapMicroCCD, 'perPaymentCapMicroCCD'),
    walletCap: micro(agent.walletCapMicroCCD, 'walletCapMicroCCD'),
    autoCap: micro(agent.autoCapMicroCCD, 'autoCapMicroCCD'),
    supervisedCap: micro(agent.supervisedCapMicroCCD, 'supervisedCapMicroCCD'),
    payees: agent.payees.map((p) => ({ address: accountHex(p.account), label: p.label }))
      .sort((a, b) => (a.address < b.address ? -1 : 1)),
  })).sort((a, b) => (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0));
  const issuedAt = BigInt(nowSeconds);
  return buildBundle({
    genesis: TESTNET_GENESIS, owner: accountHex(OWNER_ACCOUNT), deviceKey: DEVICE_KEY,
    epoch: BigInt(policy.epoch), issuedAt, expiresAt: issuedAt + BigInt(policy.lifetimeHours * 3600),
    totalBudget: micro(policy.totalBudgetMicroCCD, 'totalBudgetMicroCCD'),
  }, leaves);
}

/** Public record of an activated bundle; agents present one leaf from it. */
export interface BundleFile {
  envelope: string;
  envelopeHash: string;
  signature: string;
  epoch: string;
  issuedAt: string;
  expiresAt: string;
  leaves: { agentId: string; index: number; leaf: string; proof: string[] }[];
  /** Decoded leaves for people and clients; sellers trust only the proof-checked leaf bytes. */
  agents: { agentId: string; wallet: string; badge: string; dailyCap: string; perPaymentCap: string; walletCap: string; autoCap: string; supervisedCap: string; payees: { address: string; label: string }[] }[];
  commitment: { transactionHash: string; blockHash: string; data: string };
}

export function bundleLeaves(bundle: Bundle): BundleFile['leaves'] {
  return bundle.leaves.map((leaf, index) => ({
    agentId: leaf.agentId, index, leaf: bundle.leafBytes[index]!.toString('hex'), proof: merkleProof(bundle.leafBytes, index),
  }));
}

export function presentFor(file: BundleFile, agentId: string): PresentedPermission & { commitment: string } {
  const entry = file.leaves.find((leaf) => leaf.agentId === agentId);
  if (!entry) throw new Error(`Agent ${agentId} is not in the bundle`);
  return { envelope: file.envelope, signature: file.signature, leaf: entry.leaf, index: entry.index, proof: entry.proof, commitment: file.commitment.transactionHash };
}
