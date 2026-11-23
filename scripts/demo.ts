import { evaluatePayment, type Permission, type PaymentRequest } from '../packages/protocol/src/policy.js';

const now = Math.floor(Date.now() / 1000);
const permission: Permission = {
  version: 1, network: 'concordium-testnet', leaseId: 'demo-day', agentId: 'research-agent',
  validFrom: now, expiresAt: now + 120, asset: 'CCD', dailyCap: '10000000',
  unattendedCap: '1000000', autoPerPaymentCap: '100000', supervisedPerPaymentCap: '2000000',
  allowedPayees: ['data-service'],
};
const request: PaymentRequest = {
  requestId: 'demo-request', leaseId: permission.leaseId, agentId: permission.agentId,
  network: permission.network, asset: permission.asset, payee: 'data-service', amount: '50000', expiresAt: now + 60,
};
const context = { now, deviceOnline: true, payeeVerified: true, spentAndReserved: '0', unattendedSpentAndReserved: '0' };
console.log('Boop policy simulation — no hardware, signatures, or blockchain payments.');
for (const [scenario, change, state] of [
  ['Small offline purchase', {}, { deviceOnline: false }],
  ['Supervised purchase', { amount: '1500000' }, {}],
  ['Large purchase', { amount: '3000000' }, {}],
  ['Unverified allowed payee', {}, { payeeVerified: false }],
  ['Out-of-scope attack', { payee: 'attacker' }, {}],
  ['Expired lease', {}, { now: now + 121 }],
] as const) console.log(scenario, evaluatePayment(permission, { ...request, ...change }, { ...context, ...state }));
