import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { evaluatePayment, units, type Permission, type PaymentRequest, type PolicyContext } from '../src/policy.js';
import { permissionBytes, permissionDigest } from '../src/signing.js';

const permission: Permission = {
  version: 1, network: 'concordium-testnet', leaseId: 'day-1', agentId: 'researcher',
  validFrom: 1000, expiresAt: 2000, asset: 'CCD', dailyCap: '1000', unattendedCap: '100',
  autoPerPaymentCap: '20', supervisedPerPaymentCap: '200', allowedPayees: ['seller-a', 'seller-b'],
};
const request: PaymentRequest = {
  requestId: 'request-1', leaseId: 'day-1', agentId: 'researcher', network: 'concordium-testnet',
  asset: 'CCD', payee: 'seller-a', amount: '10', expiresAt: 1900,
};
const context: PolicyContext = {
  now: 1500, deviceOnline: true, payeeVerified: true, spentAndReserved: '0', unattendedSpentAndReserved: '0',
};
test('small verified payment can run offline', () => {
  assert.equal(evaluatePayment(permission, request, { ...context, deviceOnline: false }).tier, 'auto');
});
test('larger payment requires countdown; over supervised cap requires explicit approval', () => {
  assert.deepEqual(evaluatePayment(permission, { ...request, amount: '100' }, context), {
    tier: 'supervised', reason: 'veto-window-required', vetoSeconds: 15,
  });
  assert.equal(evaluatePayment(permission, { ...request, amount: '201' }, context).tier, 'explicit');
});
test('unverified allowed recipient requires explicit approval even for a small payment', () => {
  assert.equal(evaluatePayment(permission, request, { ...context, payeeVerified: false }).tier, 'explicit');
});
test('out-of-scope recipient is blocked regardless of badge', () => {
  assert.equal(evaluatePayment(permission, { ...request, payee: 'attacker' }, context).tier, 'blocked');
});
test('explicit and supervised paths fail closed while offline', () => {
  for (const amount of ['100', '201']) assert.equal(evaluatePayment(permission, { ...request, amount }, { ...context, deviceOnline: false }).tier, 'blocked');
});
test('lease and request time boundaries reject stale and future authority', () => {
  for (const now of [999, 1900, 2000, NaN]) assert.equal(evaluatePayment(permission, request, { ...context, now }).tier, 'blocked');
  assert.equal(evaluatePayment(permission, { ...request, expiresAt: 2001 }, context).tier, 'blocked');
});
test('budget includes reserved payments and cannot be overridden explicitly', () => {
  assert.equal(evaluatePayment(permission, request, { ...context, spentAndReserved: '995' }).tier, 'blocked');
  assert.equal(evaluatePayment(permission, request, { ...context, spentAndReserved: '100', unattendedSpentAndReserved: '100' }).tier, 'supervised');
});
test('different lease or agent cannot borrow permissions', () => {
  for (const patch of [{ leaseId: 'old' }, { agentId: 'other' }]) {
    assert.equal(evaluatePayment(permission, { ...request, ...patch }, context).tier, 'blocked');
  }
});
test('reject malformed and unsafe financial inputs', () => {
  for (const amount of ['-1', '1.2', '01', '1e3', '18446744073709551616', '']) {
    assert.throws(() => units(amount));
    assert.equal(evaluatePayment(permission, { ...request, amount }, context).tier, 'blocked');
  }
  assert.equal(evaluatePayment(permission, { ...request, amount: '0' }, context).tier, 'blocked');
});
test('invalid policy never authorizes a payment', () => {
  assert.equal(evaluatePayment({ ...permission, unattendedCap: '1001' }, request, context).tier, 'blocked');
  assert.equal(evaluatePayment(permission, { ...request, requestId: undefined } as unknown as PaymentRequest, context).tier, 'blocked');
});
test('permission bytes are deterministic across object and payee order', () => {
  assert.equal(permissionDigest(permission), permissionDigest({ ...permission, allowedPayees: ['seller-b', 'seller-a'] }));
});
test('Ed25519 signature rejects changes to permission scope and limits', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const signature = sign(null, permissionBytes(permission), privateKey);
  assert.equal(verify(null, permissionBytes(permission), publicKey, signature), true);
  for (const patch of [{ dailyCap: '2000' }, { allowedPayees: ['attacker'] }, { leaseId: 'day-2' }]) {
    assert.equal(verify(null, permissionBytes({ ...permission, ...patch }), publicKey, signature), false);
  }
});
