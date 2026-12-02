import type { Store } from './json-store.js';
import type { TransferOutcome } from './chain.js';

// Top-ups of unattended agent wallets. The balance cap is enforced here against
// the finalized chain balance; the device independently bounds each top-up by
// the wallet cap and all spending by the bundle's daily and total budgets, and
// pays only the wallet it reviewed. A wrong balance from the host can therefore
// overfill a wallet, but never past the agent's daily cap in one epoch.

export interface FundingRecord {
  id: string; // epoch:agent:counter
  agentId: string;
  epoch: string;
  wallet: string;
  amount: string;
  nonce: string;
  expiry: number;
  digest: string;
  /** `prepared`: sent to the device, signature not stored. */
  status: 'prepared' | 'signed' | 'finalized' | 'failed' | 'expired';
  signedTransaction?: unknown;
  transaction?: string;
}
export interface FundingState { records: FundingRecord[] }

/**
 * Amount that brings the wallet up to its cap. Sponsored transfers cost the
 * wallet nothing, so there is no fee headroom by default; a wallet paying its
 * own fees would need `feeHeadroom` on top of what it may spend.
 */
export function planTopUp(p: { walletCap: bigint; balance: bigint; pendingIn: bigint; feeHeadroom?: bigint }): bigint {
  const target = p.walletCap + (p.feeHeadroom ?? 0n);
  const missing = target - p.balance - p.pendingIn;
  // The device never signs more than the cap in one top-up.
  return missing <= 0n ? 0n : missing > p.walletCap ? p.walletCap : missing;
}

export function openRecord(state: FundingState, agentId: string): FundingRecord | undefined {
  return state.records.find((r) => r.agentId === agentId && (r.status === 'prepared' || r.status === 'signed'));
}

export interface FundingChain {
  outcome(hash: string): Promise<TransferOutcome>;
  finalizedTime(): Promise<number>;
  submit(record: FundingRecord): Promise<void>;
}

/**
 * Settle the state of an unfinished top-up before any new one. A timeout alone
 * never releases it: only a finalized result, or a finalized block later than
 * the transaction's expiry, closes the record.
 */
export async function reconcile(store: Store<FundingState>, agentId: string, chain: FundingChain): Promise<'clear' | 'pending'> {
  const state = store.read();
  const record = openRecord(state, agentId);
  if (!record) return 'clear';
  const close = (status: FundingRecord['status']): 'clear' => { record.status = status; store.write(state); return 'clear'; };
  // Read the chain time first: if it is past the expiry, a later "absent" is final.
  const time = await chain.finalizedTime();
  if (record.status === 'prepared') {
    // The signature never reached this host, but it may exist elsewhere.
    return time > record.expiry ? close('expired') : 'pending';
  }
  const outcome = await chain.outcome(record.transaction!);
  if (outcome.state === 'finalized') {
    const exact = outcome.recipient === record.wallet && outcome.amount === record.amount;
    return close(exact ? 'finalized' : 'failed');
  }
  if (outcome.state === 'failed') return close('failed');
  if (outcome.state === 'absent') {
    if (time > record.expiry) return close('expired');
    await chain.submit(record); // Identical bytes, identical nonce: cannot pay twice.
  }
  return 'pending';
}
