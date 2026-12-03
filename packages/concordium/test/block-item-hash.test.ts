import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { blockItemHash } from '../src/x402-payment.js';

test('computed transaction hash is the one the chain reported', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/settled-agent-payment.json', import.meta.url), 'utf8'));
  assert.equal(blockItemHash(fixture.sponsored), fixture.transaction);
});
