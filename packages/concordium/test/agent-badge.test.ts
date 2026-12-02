import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cardHash, checkBadge, decodeAgentOf, encodeRegister, encodeSetAgentUri, encodeSetAgentWallet, fetchAgentCard, isPublicAddress, tokenIdBytes, walletProofBytes,
} from '../src/agent-badge.js';
import { accountHex } from '../src/bundle-file.js';

// Live testnet agentOf records read December 2, 2026 (public chain data).
const ACTIVE = '01085b060000000000001009eb92ca3c4d944bff9359641d1be1a86b4f438058984ec48468ba2a7adf3d013400000068747470733a2f2f63726166742e6d696e64617869732e6d652f6167656e742d636172642f6167656e742d636172642e6a736f6e0153c4ad9ee81c4349988815ca7fcb2da2e8631faf3808d9655c7eac2e39c442e600011009eb92ca3c4d944bff9359641d1be1a86b4f438058984ec48468ba2a7adf3d006df2a335a2010000000000000000';

test('decodes a live registry record', () => {
  const record = decodeAgentOf(Buffer.from(ACTIVE, 'hex'))!;
  assert.equal(record.tokenId, 1627n);
  assert.equal(record.owner, accountHex('34osA6yCUSBACYc2kE1Th3xSrTVVxA9TF76Y9S1gQ37U43Hm7H'));
  assert.equal(record.wallet, record.owner);
  assert.equal(record.uri, 'https://craft.mindaxis.me/agent-card/agent-card.json');
  assert.equal(record.cardHash, '53c4ad9ee81c4349988815ca7fcb2da2e8631faf3808d9655c7eac2e39c442e6');
  assert.equal(record.revoked, false);
  assert.equal(decodeAgentOf(Buffer.from('00', 'hex')), undefined);
  // The status byte precedes the registration time; 01 is revoked on chain.
  const revoked = Buffer.from(ACTIVE, 'hex');
  revoked[revoked.length - 15] = 1;
  assert.equal(decodeAgentOf(revoked)!.revoked, true);
  assert.throws(() => decodeAgentOf(Buffer.from(ACTIVE.slice(0, 100), 'hex')), /Truncated/);
  const external = Buffer.from(ACTIVE, 'hex');
  external[external.length - 15 - 34] = 1;
  assert.throws(() => decodeAgentOf(external), /external reference/);
});

test('write encodings match the registry service builders', () => {
  const M = accountHex('4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj');
  assert.equal(encodeRegister().toString('hex'), '00000000000000');
  assert.equal(encodeRegister('https://x.io/a.json', 'ab'.repeat(32)).toString('hex'),
    '011300000068747470733a2f2f782e696f2f612e6a736f6e01' + 'ab'.repeat(32) + '0000000000');
  assert.equal(encodeSetAgentUri(1627n, 'https://x.io/a.json', 'ab'.repeat(32)).toString('hex'),
    '085b06000000000000' + '011300000068747470733a2f2f782e696f2f612e6a736f6e' + '01' + 'ab'.repeat(32));
  assert.equal(tokenIdBytes(1627n).toString('hex'), '085b06000000000000');
  assert.equal(walletProofBytes({ tokenId: 1627n, owner: accountHex('34osA6yCUSBACYc2kE1Th3xSrTVVxA9TF76Y9S1gQ37U43Hm7H'), wallet: M, nonce: 0n, deadlineMs: 1_800_000_000_000n }).toString('hex'),
    '4349532d383030342f76312f7365744167656e7457616c6c65745b060000000000001009eb92ca3c4d944bff9359641d1be1a86b4f438058984ec48468ba2a7adf3dc88a1bb7aff1ddd20c8780c0d7fb0b74628f5ecca34284acca383fd09231c8be000000000000000000505c18a3010000023200000000000000000000000000004221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796');
  assert.equal(encodeSetAgentWallet({ tokenId: 1627n, wallet: M, deadlineMs: 1_800_000_000_000n, signature: 'ab'.repeat(64) }).toString('hex'),
    '085b06000000000000c88a1bb7aff1ddd20c8780c0d7fb0b74628f5ecca34284acca383fd09231c8be00505c18a301000045000000' + '0100010000' + 'ab'.repeat(64));
});

const owner = '11'.repeat(32), wallet = '22'.repeat(32);
const card = (agentId: unknown, agentRegistry = 'ccd:4221332d34e1694168c2a0c0b3fd0f27:12802.0') => Buffer.from(JSON.stringify({ name: 'x', registrations: [{ agentId, agentRegistry }] }));
const good = card(9);
const record = { tokenId: 9n, owner, wallet, uri: 'https://x.io/a', cardHash: cardHash(good), revoked: false };
const serve = (bytes: Buffer) => async () => bytes;

test('badge check covers status, owner, wallet, card bytes and card identity', async () => {
  const expected = { owner, wallet };
  assert.equal(await checkBadge(record, expected, serve(good)), 'ok');
  assert.equal(await checkBadge(undefined, expected, serve(good)), 'badge_missing');
  assert.equal(await checkBadge({ ...record, revoked: true }, expected, serve(good)), 'badge_revoked');
  assert.equal(await checkBadge({ ...record, owner: wallet }, expected, serve(good)), 'badge_owner_mismatch');
  assert.equal(await checkBadge({ ...record, wallet: owner }, expected, serve(good)), 'badge_wallet_mismatch');
  const { cardHash: _hash, ...unanchored } = record;
  assert.equal(await checkBadge(unanchored, expected, serve(good)), 'card_not_anchored');
  assert.equal(await checkBadge(record, expected, async () => { throw new Error('down'); }), 'card_unavailable');
  assert.equal(await checkBadge(record, expected, serve(Buffer.concat([good, Buffer.from('\n')]))), 'card_mismatch');
  for (const other of [card(8), card(9, 'ccd:4221332d34e1694168c2a0c0b3fd0f27:1.0'), card('nope'), Buffer.from('{}'), Buffer.from('not json'), Buffer.from('null')]) {
    assert.equal(await checkBadge({ ...record, cardHash: cardHash(other) }, expected, serve(other)), 'card_wrong_agent');
  }
});

test('agent card fetch refuses non-public and non-https targets', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', 'not-an-ip']) assert.equal(isPublicAddress(address), false, address);
  for (const address of ['1.1.1.1', '140.82.121.3', '2606:4700::1111']) assert.equal(isPublicAddress(address), true, address);
  for (const uri of ['http://example.com/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://localhost/a', 'https://u:p@example.com/', 'https://example.com:8443/', 'file:///etc/passwd', 'data:application/json,{}']) {
    await assert.rejects(fetchAgentCard(uri));
  }
});
