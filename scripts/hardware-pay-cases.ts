// Prints no-press payment rejection cases with SDK-computed expected digests.
import { AccountAddress, CcdAmount, SequenceNumber, TransactionExpiry } from '@concordium/web-sdk';
import { AccountTransactionV1, Transaction } from '@concordium/web-sdk/transactions';
const A = '39mPWD5wMdgQNw6LCxSfHDhSSjRA9EMoQrLYHDPjCyU8ZrgVi8', M = '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj';
const hex = (a: string) => Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(a))).toString('hex');
const digest = (amount: bigint, nonce: bigint, expiry: bigint) => Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(
  Transaction.transfer({ toAddress: AccountAddress.fromBase58(M), amount: CcdAmount.fromMicroCcd(amount) })
    .addMetadata({ sender: AccountAddress.fromBase58(A), nonce: SequenceNumber.create(nonce), expiry: TransactionExpiry.fromEpochSeconds(expiry) })
    .addSponsor(AccountAddress.fromBase58(M)).build()))).toString('hex');
const cmd = (s: string, amt: string, n: string, e: string) => `pay ${s} ${hex(M)} ${hex(M)} ${amt} ${n} ${e}`;
console.log(JSON.stringify([
  // Device last signed nonce 4 (December 2 settlement); window is +16.
  { cmd: cmd(hex(A), '50000', '5', '1800000000'), expect: `BOOP_PAY_PENDING ${digest(50000n, 5n, 1800000000n)} ${M} ${M}` },
  { cmd: 'cancel', expect: 'BOOP_STATUS Cancelled' },
  { cmd: cmd(hex(M), '50000', '2', '1800000000'), expect: 'BOOP_ERROR sender_not_enrolled' },
  { cmd: cmd(hex(A), '1000001', '2', '1800000000'), expect: 'BOOP_ERROR amount_limit' },
  { cmd: cmd(hex(A), '0', '2', '1800000000'), expect: 'BOOP_ERROR amount_limit' },
  { cmd: cmd(hex(A), '050000', '2', '1800000000'), expect: 'BOOP_ERROR invalid_payment' },
  { cmd: cmd(hex(A), '50000', '0', '1800000000'), expect: 'BOOP_ERROR nonce_reused' },
  { cmd: cmd(hex(A), '50000', '4', '1800000000'), expect: 'BOOP_ERROR nonce_reused' },
  { cmd: cmd(hex(A), '50000', '21', '1800000000'), expect: 'BOOP_ERROR nonce_window' },
  { cmd: cmd(hex(A), '50000', '18446744073709551615', '1800000000'), expect: 'BOOP_ERROR nonce_window' },
  { cmd: cmd(hex(A), '50000', '5', '1800000000') + ' extra', expect: 'BOOP_ERROR invalid_payment' },
  { cmd: `pay ${hex(A)} ${hex(A)} ${hex(M)} 50000 5 1800000000`, expect: 'BOOP_ERROR self_reference' },
  { cmd: `pay ${hex(A)} ${hex(M)} ${'5a'.repeat(32)} 50000 5 1800000000`, expect: 'BOOP_ERROR payee_not_allowed' },
  { cmd: 'cancel', expect: 'BOOP_STATUS Idle' },
  // Settlement results are display-only and accepted only right after signing.
  { cmd: `pay-result ${'ab'.repeat(32)} paid ${'cd'.repeat(32)}`, expect: 'BOOP_ERROR no_result_expected' },
  { cmd: `pay-result ${'ab'.repeat(32)} failed`, expect: 'BOOP_ERROR no_result_expected' },
  { cmd: `pay-result ${'ab'.repeat(32)} paid xyz`, expect: 'BOOP_ERROR invalid_result' },
  { cmd: `pay-result ${'AB'.repeat(32)} failed`, expect: 'BOOP_ERROR invalid_result' },
  { cmd: 'payment-sign deadbeef', expect: 'BOOP_ERROR unknown_command' },
]));
