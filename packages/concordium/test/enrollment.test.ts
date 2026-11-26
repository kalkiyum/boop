import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AccountAddress,
  getAccountTransactionHandler,
  getEnergyCost,
  serializeAccountTransactionPayload,
  type AccountInfo,
  type UpdateCredentialKeysInput,
  type WalletExportFormat,
} from '@concordium/web-sdk';
import {
  buildKeyUpdate,
  checkWalletExport,
  ed25519PublicFromSeed,
  planDeviceKeyAddition,
} from '../src/enrollment.js';

// Synthetic fixtures only: no real keys, accounts or network access.
const seed = '01'.repeat(32);
const walletKey = ed25519PublicFromSeed(seed);
const deviceKey = 'fce2d0b9d839fa546826d8ed5ac01d4b31b6253e06948c02c66182d4715bc466';
const address = AccountAddress.toBase58(AccountAddress.fromBuffer(new Uint8Array(32).fill(0x44).buffer));
const credId = 'a1' + '00'.repeat(47);

function wallet(overrides: Partial<WalletExportFormat> = {}, signKey = seed): WalletExportFormat {
  return {
    type: 'concordium-browser-wallet-account', v: 0, environment: 'testnet',
    value: {
      address,
      credentials: { 0: credId },
      accountKeys: { threshold: 1, keys: { 0: { threshold: 1, keys: { 0: { signKey, verifyKey: walletKey } } } } },
    },
    ...overrides,
  } as WalletExportFormat;
}

function account(keys: Record<number, string> = { 0: walletKey }, addr = address): AccountInfo {
  return {
    accountAddress: AccountAddress.fromBase58(addr),
    accountThreshold: 1,
    accountCredentials: {
      0: { v: 0, value: { type: 'normal', contents: {
        credId,
        credentialPublicKeys: {
          threshold: 1,
          keys: Object.fromEntries(Object.entries(keys).map(([i, verifyKey]) => [i, { schemeId: 'Ed25519', verifyKey }])),
        },
      } } },
    },
  } as unknown as AccountInfo;
}

test('derives the Ed25519 public key from an RFC 8032 seed', () => {
  // RFC 8032 section 7.1, test 1.
  assert.equal(
    ed25519PublicFromSeed('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'),
    'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
  );
});

test('wallet export checks reject wrong network, main account and mismatched keys', () => {
  assert.deepEqual(checkWalletExport(wallet()), { address, verifyKey: walletKey });
  assert.throws(() => checkWalletExport(wallet({ environment: 'mainnet' })), /not testnet/);
  const main = wallet();
  main.value.address = '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj';
  assert.throws(() => checkWalletExport(main), /main funded wallet/);
  assert.throws(() => checkWalletExport(wallet({}, '02'.repeat(32))), /does not match/);
});

test('plans a 1-of-2 device key addition with stable confirmation code', () => {
  const plan = planDeviceKeyAddition(account(), walletKey, deviceKey);
  assert.deepEqual(plan.newKeys, { 0: walletKey, 1: deviceKey });
  assert.equal(plan.newThreshold, 1);
  assert.equal(plan.deviceKeyIndex, 1);
  assert.match(plan.confirmationCode, /^[0-9a-f]{8}$/);
  assert.equal(planDeviceKeyAddition(account(), walletKey, deviceKey).confirmationCode, plan.confirmationCode);
});

test('plan refuses existing device key, foreign key layout and main account', () => {
  assert.throws(() => planDeviceKeyAddition(account({ 0: walletKey, 1: deviceKey }), walletKey, deviceKey), /exactly the exported/);
  assert.throws(() => planDeviceKeyAddition(account({ 0: deviceKey }), walletKey, deviceKey), /exactly the exported/);
  assert.throws(() => planDeviceKeyAddition(account(), walletKey, walletKey), /already present/);
  assert.throws(() => planDeviceKeyAddition(account(), walletKey, 'XY'), /64 lowercase/);
  assert.throws(
    () => planDeviceKeyAddition(account({ 0: walletKey }, '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj'), walletKey, deviceKey),
    /main funded/,
  );
});

test('key update serializes credId, both keys and threshold with the correct energy', () => {
  const plan = planDeviceKeyAddition(account(), walletKey, deviceKey);
  const tx = buildKeyUpdate(plan, 1n, 1_700_000_300n);
  const payload = serializeAccountTransactionPayload(tx).toString('hex');
  assert.equal(payload, '0d' + credId + '02' + '0000' + walletKey + '0100' + deviceKey + '01');
  // Base 500 * 1 credential + 100 * 2 keys: the count wallet 2.12.2 loses.
  assert.equal(getAccountTransactionHandler(tx.type).getBaseEnergyCost(tx.payload as UpdateCredentialKeysInput), 700n);
  // Plus 100 per signature and 1 per byte of 60-byte header and payload.
  assert.equal(getEnergyCost(tx.type, tx.payload, 1n).value, 700n + 100n + BigInt(60 + payload.length / 2));
});
