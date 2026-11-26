import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertTestnet, TESTNET_GENESIS } from '../src/network.js';

test('testnet gate rejects mainnet, truncated and changed genesis hashes', () => {
  assert.doesNotThrow(() => assertTestnet(TESTNET_GENESIS));
  for (const hash of [
    '9dd9ca4d19e9393877d2c44b70f89acbfc0883c2243e5eeaecc0d1cd0503f478',
    TESTNET_GENESIS.slice(0, 32), TESTNET_GENESIS.slice(0, -1) + '0', '',
  ]) assert.throws(() => assertTestnet(hash), /does not match/);
});
