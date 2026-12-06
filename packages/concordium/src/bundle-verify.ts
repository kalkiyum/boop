import { AccountAddress, verifyMessageSignature, type AccountInfo } from '@concordium/web-sdk';
import {
  decodeEnvelope,
  decodeLeaf,
  verifyMerkleProof,
  type AgentLeaf,
  type Envelope,
} from '../../protocol/src/bundle.js';
import { TESTNET_GENESIS } from './network.js';

/** What an agent presents to a seller alongside an x402 payment. */
export interface PresentedPermission {
  envelope: string; // hex
  signature: string; // hex, device Ed25519 over the owner account message digest
  leaf: string; // hex
  index: number;
  proof: string[];
}

export interface SellerContext {
  /** Seller's own clock, Unix seconds. */
  now: bigint;
  /** Highest epoch this seller has seen for the owner; lower epochs are superseded. */
  latestEpoch: bigint;
  /** Owner account as read from a finalized block by the seller. */
  ownerAccount: Pick<AccountInfo, 'accountThreshold' | 'accountCredentials' | 'accountAddress'>;
}

export type RejectReason =
  | 'bad_envelope' | 'wrong_network' | 'owner_mismatch' | 'device_not_bound' | 'bad_signature'
  | 'not_yet_valid' | 'expired' | 'superseded' | 'bad_proof' | 'bad_leaf';

export class PermissionRejected extends Error {
  constructor(readonly reason: RejectReason) { super(reason); }
}

const SIG = /^[0-9a-f]{128}$/;
const CLOCK_SKEW = 120n;

/** Find the device key on the owner account: this is the owner/device binding. */
export function deviceKeyIndex(account: SellerContext['ownerAccount'], deviceKey: string): { credential: number; key: number } | undefined {
  const found: { credential: number; key: number }[] = [];
  for (const [credential, entry] of Object.entries(account.accountCredentials)) {
    for (const [key, value] of Object.entries(entry.value.contents.credentialPublicKeys.keys)) {
      if (value?.schemeId === 'Ed25519' && value.verifyKey === deviceKey) found.push({ credential: Number(credential), key: Number(key) });
    }
  }
  return found.length === 1 ? found[0] : undefined;
}

/**
 * Seller-side check of a device-signed permission bundle and one agent leaf.
 * It does not check settlement; the payment is checked with checkPaymentScope.
 */
export async function verifyPresentedPermission(p: PresentedPermission, ctx: SellerContext): Promise<{ envelope: Envelope; leaf: AgentLeaf }> {
  const reject = (reason: RejectReason): never => { throw new PermissionRejected(reason); };
  let envelope: Envelope;
  try {
    envelope = decodeEnvelope(Buffer.from(p.envelope, 'hex'));
  } catch {
    return reject('bad_envelope');
  }
  if (envelope.genesis !== TESTNET_GENESIS) reject('wrong_network');
  const owner = Buffer.from(AccountAddress.toBuffer(ctx.ownerAccount.accountAddress)).toString('hex');
  if (envelope.owner !== owner) reject('owner_mismatch');
  const slot = deviceKeyIndex(ctx.ownerAccount, envelope.deviceKey);
  if (!slot) return reject('device_not_bound');
  if (!SIG.test(p.signature)) reject('bad_signature');
  const valid = await verifyMessageSignature(
    Buffer.from(p.envelope, 'hex'), { [slot.credential]: { [slot.key]: p.signature } }, ctx.ownerAccount,
  ).catch(() => false);
  if (!valid) reject('bad_signature');
  if (ctx.now + CLOCK_SKEW < envelope.issuedAt) reject('not_yet_valid');
  if (ctx.now >= envelope.expiresAt) reject('expired');
  if (envelope.epoch < ctx.latestEpoch) reject('superseded');
  const leafBytes = Buffer.from(p.leaf, 'hex');
  if (!/^[0-9a-f]*$/.test(p.leaf) || !verifyMerkleProof(leafBytes, p.index, envelope.leafCount, p.proof, envelope.root)) {
    reject('bad_proof');
  }
  let leaf: AgentLeaf;
  try {
    leaf = decodeLeaf(leafBytes, envelope.owner);
  } catch {
    return reject('bad_leaf');
  }
  return { envelope, leaf };
}

/**
 * Per-payment scope from the leaf. The agent pays from its own wallet up to the
 * unattended cap, or the owner account pays through the device. Cumulative limits: the device
 * bounds what reaches the wallet; a seller cannot see other sellers' payments.
 */
export function checkPaymentScope(
  envelope: Envelope, leaf: AgentLeaf,
  payment: { sender: string; recipient: string; amount: bigint; expiry: bigint },
  /** An owner payment may go to an unlisted payee: the device shows it in full and needs a hold. */
  options: { newPayee?: boolean } = {},
): 'ok' | 'sender_not_authorized' | 'payee_not_allowed' | 'amount_over_cap' | 'expiry_after_bundle' {
  if (payment.sender !== leaf.wallet && payment.sender !== envelope.owner) return 'sender_not_authorized';
  const listed = leaf.payees.some((payee) => payee.address === payment.recipient);
  const newPayee = options.newPayee === true && payment.sender === envelope.owner &&
    payment.recipient !== envelope.owner && payment.recipient !== leaf.wallet;
  if (!listed && !newPayee) return 'payee_not_allowed';
  if (payment.amount < 1n || payment.amount > (payment.sender === leaf.wallet ? leaf.autoCap : leaf.perPaymentCap)) return 'amount_over_cap';
  if (payment.expiry > envelope.expiresAt) return 'expiry_after_bundle';
  return 'ok';
}
