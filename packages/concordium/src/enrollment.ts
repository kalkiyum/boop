import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import {
  AccountAddress,
  AccountTransactionType,
  CredentialRegistrationId,
  SequenceNumber,
  TransactionExpiry,
  type AccountInfo,
  type AccountTransaction,
  type CredentialPublicKeys,
  type UpdateCredentialKeysInput,
  type WalletExportFormat,
} from '@concordium/web-sdk';

// The user's main funded wallet account. Enrollment must never target it: the
// agreed design uses a separate throwaway testnet account for the device key.
export const PROTECTED_ACCOUNTS = new Set(['4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj']);

const HEX_KEY = /^[0-9a-f]{64}$/;

export interface EnrollmentPlan {
  account: string;
  credentialIndex: number;
  credId: string;
  currentKeys: Record<number, string>;
  currentThreshold: number;
  newKeys: Record<number, string>;
  newThreshold: number;
  accountThreshold: number;
  deviceKeyIndex: number;
  numberOfCredentials: number;
  /** Stable code over the reviewed key change (not nonce/expiry). */
  confirmationCode: string;
  custodyNote: string;
}

/** Ed25519 public key for a raw 32-byte hex seed, using Node's own crypto. */
export function ed25519PublicFromSeed(seedHex: string): string {
  if (!HEX_KEY.test(seedHex)) throw new Error('Sign key must be 64 lowercase hex characters');
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seedHex, 'hex')]);
  const spki = createPublicKey(createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })).export({ format: 'der', type: 'spki' });
  return spki.subarray(-32).toString('hex');
}

/**
 * Validate a wallet export for testnet enrollment. Returns only public facts so
 * callers can log them; never return or print the signing key.
 */
export function checkWalletExport(wallet: WalletExportFormat): { address: string; verifyKey: string } {
  if (wallet.environment !== 'testnet') throw new Error(`Wallet export is for ${wallet.environment}, not testnet`);
  const address = AccountAddress.toBase58(AccountAddress.fromBase58(wallet.value.address));
  if (PROTECTED_ACCOUNTS.has(address)) {
    throw new Error('Refusing to enroll into the main funded wallet account; use a separate throwaway testnet account');
  }
  const credentials = wallet.value.accountKeys.keys;
  const indices = Object.keys(credentials);
  if (indices.length !== 1 || indices[0] !== '0') throw new Error('Expected exactly one credential (index 0) in the export');
  const keys = credentials[0]?.keys ?? {};
  const key = keys[0];
  if (Object.keys(keys).length !== 1 || !key) throw new Error('Expected exactly one key (index 0) in the export');
  const { signKey, verifyKey } = key;
  if (!HEX_KEY.test(verifyKey)) throw new Error('Export verify key is malformed');
  if (ed25519PublicFromSeed(signKey) !== verifyKey) throw new Error('Export sign key does not match its verify key');
  return { address, verifyKey };
}

/**
 * Plan adding the device key to credential 0 while keeping the existing wallet
 * key at a 1-of-2 credential threshold. This is reversible from the wallet key
 * and does not give the device exclusive custody.
 */
export function planDeviceKeyAddition(account: AccountInfo, walletVerifyKey: string, devicePublicKey: string): EnrollmentPlan {
  if (!HEX_KEY.test(devicePublicKey)) throw new Error('Device public key must be 64 lowercase hex characters');
  const address = AccountAddress.toBase58(account.accountAddress);
  if (PROTECTED_ACCOUNTS.has(address)) throw new Error('Refusing to plan enrollment for the main funded wallet account');
  const credentials = Object.entries(account.accountCredentials);
  const [first] = credentials;
  if (credentials.length !== 1 || !first || first[0] !== '0') throw new Error('Expected exactly one on-chain credential at index 0');
  const contents = first[1].value.contents;
  const credId = 'credId' in contents ? contents.credId : contents.regId;
  const { keys, threshold } = contents.credentialPublicKeys;
  const currentKeys: Record<number, string> = {};
  for (const [index, key] of Object.entries(keys)) {
    if (!key || key.schemeId !== 'Ed25519') throw new Error('On-chain credential has an unknown key scheme');
    currentKeys[Number(index)] = key.verifyKey;
  }
  if (Object.keys(currentKeys).length !== 1 || currentKeys[0] !== walletVerifyKey) {
    throw new Error('On-chain credential 0 must hold exactly the exported wallet key at index 0');
  }
  if (Object.values(currentKeys).includes(devicePublicKey) || devicePublicKey === walletVerifyKey) {
    throw new Error('Device key is already present on this account');
  }
  const newKeys = { 0: walletVerifyKey, 1: devicePublicKey };
  const newThreshold = 1;
  const confirmationCode = createHash('sha256')
    .update(JSON.stringify(['boop-enroll-v1', address, credId, newKeys, newThreshold]))
    .digest('hex')
    .slice(0, 8);
  return {
    account: address,
    credentialIndex: 0,
    credId,
    currentKeys,
    currentThreshold: threshold,
    newKeys,
    newThreshold,
    accountThreshold: account.accountThreshold,
    deviceKeyIndex: 1,
    numberOfCredentials: credentials.length,
    confirmationCode,
    custodyNote: '1-of-2: wallet key 0 OR device key 1 can sign. Device binding only, not exclusive device custody.',
  };
}

/** Legacy-format transaction: SDK 12.0.3's new builder rejects type 13. */
export function buildKeyUpdate(plan: EnrollmentPlan, nonce: bigint, expiryEpochSeconds: bigint): AccountTransaction {
  const keys: CredentialPublicKeys = {
    threshold: plan.newThreshold,
    keys: Object.fromEntries(
      Object.entries(plan.newKeys).map(([index, verifyKey]) => [index, { schemeId: 'Ed25519', verifyKey }]),
    ),
  };
  const input: UpdateCredentialKeysInput = {
    credId: CredentialRegistrationId.fromHexString(plan.credId),
    keys,
    // The field wallet 2.12.2 drops; required for the energy cost.
    currentNumberOfCredentials: BigInt(plan.numberOfCredentials),
  };
  return {
    type: AccountTransactionType.UpdateCredentialKeys,
    header: {
      sender: AccountAddress.fromBase58(plan.account),
      nonce: SequenceNumber.create(nonce),
      expiry: TransactionExpiry.fromEpochSeconds(expiryEpochSeconds),
    },
    payload: input,
  };
}
