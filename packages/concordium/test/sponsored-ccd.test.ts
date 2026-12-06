import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { AccountAddress, CcdAmount, DataBlob, SequenceNumber, TransactionExpiry } from '@concordium/web-sdk';
import { AccountTransactionV1, Payload, Transaction } from '@concordium/web-sdk/transactions';

test('sponsored CCD transfer matches the protocol 10 signing vector', () => {
  // Synthetic addresses and expired fixture. No signing keys or network access.
  const sender = AccountAddress.fromBuffer(new Uint8Array(32).fill(0x11).buffer);
  const recipient = AccountAddress.fromBuffer(new Uint8Array(32).fill(0x22).buffer);
  const sponsor = AccountAddress.fromBuffer(new Uint8Array(32).fill(0x33).buffer);
  const amount = CcdAmount.fromMicroCcd(50_000n);
  const signable = Transaction.transfer({ toAddress: recipient, amount })
    .addMetadata({
      sender,
      nonce: SequenceNumber.create(42n),
      expiry: TransactionExpiry.fromEpochSeconds(1_700_000_300n),
    })
    .addSponsor(sponsor)
    .build();
  assert.equal(signable.version, 1);
  const unsigned = Transaction.preFinalized(signable);

  const expectedHeader = [
    '0001', // Sponsor present.
    '11'.repeat(32),
    '000000000000002a', // Nonce 42.
    '000000000000027b', // Energy: 300 execution + 200 signatures + 135 bytes.
    '00000029', // 41-byte payload.
    '000000006553f22c', // Expiry.
    '33'.repeat(32),
  ].join('');
  const expectedPayload = '03' + '22'.repeat(32) + '000000000000c350';
  assert.equal(Buffer.from(AccountTransactionV1.serializeHeader(unsigned.header)).toString('hex'), expectedHeader);
  assert.equal(Buffer.from(Payload.serialize(unsigned.payload)).toString('hex'), expectedPayload);

  const preimage = Buffer.from('00'.repeat(31) + '01' + expectedHeader + expectedPayload, 'hex');
  assert.deepEqual(
    Buffer.from(AccountTransactionV1.signDigest(unsigned)),
    createHash('sha256').update(preimage).digest(),
  );
  assert.deepEqual(signable.signatures, { sender: {} });
});

test('memo transfer matches the bytes the device rebuilds for a payment request', () => {
  const account = (byte: number) => AccountAddress.fromBuffer(new Uint8Array(32).fill(byte).buffer);
  const signable = Transaction.transfer({ toAddress: account(0x22), amount: CcdAmount.fromMicroCcd(50_000n) }, new DataBlob(new Uint8Array(32).fill(0x77).buffer))
    .addMetadata({ sender: account(0x11), nonce: SequenceNumber.create(42n), expiry: TransactionExpiry.fromEpochSeconds(1_700_000_300n) })
    .addSponsor(account(0x33)).build();
  const header = '0001' + '11'.repeat(32) + '000000000000002a' + '000000000000029d' /* 669 */ + '0000004b' /* 75 */ + '000000006553f22c' + '33'.repeat(32);
  const payload = '16' + '22'.repeat(32) + '0020' + '77'.repeat(32) + '000000000000c350';
  assert.equal(
    Buffer.from(AccountTransactionV1.signDigest(Transaction.preFinalized(signable) as never)).toString('hex'),
    createHash('sha256').update(Buffer.from('00'.repeat(31) + '01' + header + payload, 'hex')).digest('hex'),
  );
});
