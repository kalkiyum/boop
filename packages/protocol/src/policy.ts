export interface Permission {
  version: 1;
  network: 'concordium-testnet';
  leaseId: string;
  agentId: string;
  validFrom: number;
  expiresAt: number;
  /** All amounts are integer strings in the payment asset's smallest unit. */
  asset: 'CCD';
  dailyCap: string;
  unattendedCap: string;
  autoPerPaymentCap: string;
  supervisedPerPaymentCap: string;
  allowedPayees: string[];
}

export interface PaymentRequest {
  requestId: string;
  leaseId: string;
  agentId: string;
  network: 'concordium-testnet';
  asset: 'CCD';
  payee: string;
  amount: string;
  expiresAt: number;
}

/** Trusted inputs from the enforcement component, never from the requesting agent. */
export interface PolicyContext {
  now: number;
  deviceOnline: boolean;
  payeeVerified: boolean;
  spentAndReserved: string;
  unattendedSpentAndReserved: string;
}

export type Decision =
  | { tier: 'blocked'; reason: string }
  | { tier: 'auto'; reason: string }
  | { tier: 'supervised'; reason: string; vetoSeconds: 15 }
  | { tier: 'explicit'; reason: string };

const amountPattern = /^(0|[1-9][0-9]{0,19})$/;
const idPattern = /^[A-Za-z0-9:_-]{1,128}$/;
function identifier(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}
export function units(value: string): bigint {
  if (typeof value !== 'string' || !amountPattern.test(value)) throw new Error('Invalid amount');
  const result = BigInt(value);
  if (result > 18446744073709551615n) throw new Error('Amount exceeds uint64');
  return result;
}
function timestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
export function validatePermission(p: Permission): void {
  if (p.version !== 1 || p.network !== 'concordium-testnet' || p.asset !== 'CCD' ||
      !identifier(p.leaseId) || !identifier(p.agentId) ||
      !timestamp(p.validFrom) || !timestamp(p.expiresAt) || p.expiresAt <= p.validFrom ||
      !Array.isArray(p.allowedPayees) || p.allowedPayees.length === 0 ||
      !p.allowedPayees.every(identifier) ||
      new Set(p.allowedPayees).size !== p.allowedPayees.length) throw new Error('Invalid permission');
  const daily = units(p.dailyCap);
  const unattended = units(p.unattendedCap);
  const auto = units(p.autoPerPaymentCap);
  const supervised = units(p.supervisedPerPaymentCap);
  if (daily === 0n || unattended > daily || auto > unattended || auto > supervised || supervised > daily) {
    throw new Error('Inconsistent limits');
  }
}

/** Classification only: this neither reserves funds nor authorizes settlement. */
export function evaluatePayment(p: Permission, r: PaymentRequest, c: PolicyContext): Decision {
  const block = (reason: string): Decision => ({ tier: 'blocked', reason });
  try {
    validatePermission(p);
    const amount = units(r.amount);
    const spent = units(c.spentAndReserved);
    const unattendedSpent = units(c.unattendedSpentAndReserved);
    if (!identifier(r.requestId) || !identifier(r.payee) || !timestamp(c.now) ||
        !timestamp(r.expiresAt) || amount === 0n || unattendedSpent > spent ||
        typeof c.deviceOnline !== 'boolean' || typeof c.payeeVerified !== 'boolean') return block('invalid-input');
    if (r.network !== p.network || r.asset !== p.asset || r.agentId !== p.agentId || r.leaseId !== p.leaseId) {
      return block('permission-mismatch');
    }
    if (c.now < p.validFrom || c.now >= p.expiresAt || c.now >= r.expiresAt || r.expiresAt > p.expiresAt) {
      return block('permission-or-request-expired');
    }
    if (!p.allowedPayees.includes(r.payee)) return block('payee-out-of-scope');
    if (spent + amount > units(p.dailyCap)) return block('daily-cap-exceeded');
    if (c.payeeVerified && amount <= units(p.autoPerPaymentCap) &&
        unattendedSpent + amount <= units(p.unattendedCap)) return { tier: 'auto', reason: 'within-unattended-budget' };
    if (!c.deviceOnline) return block('device-unavailable');
    if (!c.payeeVerified || amount > units(p.supervisedPerPaymentCap)) return { tier: 'explicit', reason: 'physical-approval-required' };
    return { tier: 'supervised', reason: 'veto-window-required', vetoSeconds: 15 };
  } catch {
    return block('invalid-input');
  }
}
