import { createHash } from 'node:crypto';
import { validatePermission, type Permission } from './policy.js';

/** Fixed-order UTF-8 JSON tuple; not a Concordium transaction signing payload. */
export function permissionBytes(p: Permission): Buffer {
  validatePermission(p);
  return Buffer.from(JSON.stringify([
    'boop:permission:v1', p.network, p.leaseId, p.agentId, p.validFrom, p.expiresAt,
    p.asset, p.dailyCap, p.unattendedCap, p.autoPerPaymentCap,
    p.supervisedPerPaymentCap, [...p.allowedPayees].sort(),
  ]), 'utf8');
}

export function permissionDigest(p: Permission): string {
  return createHash('sha256').update(permissionBytes(p)).digest('hex');
}
