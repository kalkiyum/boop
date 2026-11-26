import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { TESTNET_GENESIS } from '../src/network.js';

const source = await readFile(new URL('../../../tools/wallet-check/app.js', import.meta.url), 'utf8');
const address = '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj';
function page(genesis = TESTNET_GENESIS, selected = address, delayed = false) {
  const listeners: Record<string, () => void> = {};
  let click: () => Promise<void> = async () => {};
  const button = { disabled: false, addEventListener: (_: string, fn: typeof click) => { click = fn; } };
  const status = { textContent: '' };
  const result = { textContent: '' };
  const provider = {
    on: (event: string, fn: () => void) => { listeners[event] = fn; },
    connect: async () => selected,
    getSelectedChain: async () => genesis,
    getMostRecentlySelectedAccount: async () => selected,
    sendTransaction: () => { throw new Error('Must never request a transaction'); },
    signMessage: () => { throw new Error('Must never request a signature'); },
  };
  const injectionListeners = new Map<string, () => void>();
  const browserWindow = {
    concordium: delayed ? undefined : provider,
    addEventListener: (name: string, fn: () => void) => injectionListeners.set(name, fn),
    removeEventListener: (name: string) => injectionListeners.delete(name),
  };
  runInNewContext(source, {
    setTimeout, clearTimeout,
    document: { querySelector: (id: string) => ({ '#connect': button, '#status': status, '#result': result })[id] },
    window: browserWindow,
    fetch: async () => ({ ok: true, json: async () => ({ genesis: TESTNET_GENESIS, expectedAccount: address }) }),
  });
  return { click: () => click(), status, result, listeners, button,
    inject: () => { browserWindow.concordium = provider; injectionListeners.get('concordium#initialized')?.(); },
    injectionListeners,
  };
}
test('wallet connection checks reject wrong network and unexpected account', async () => {
  for (const instance of [page('wrong-network'), page(TESTNET_GENESIS, 'unexpected-account')]) {
    await instance.click();
    assert.equal(instance.result.textContent, '');
    assert.equal(instance.button.disabled, false);
    assert.match(instance.status.textContent, /Network is not|Selected account differs/);
  }
});
test('wallet check reports connection only and clears stale results on wallet changes', async () => {
  const instance = page();
  for (const event of ['accountChanged', 'accountDisconnected', 'chainChanged']) {
    await instance.click();
    const report = JSON.parse(instance.result.textContent);
    assert.equal(report.expectedAccountMatched, true);
    assert.equal(report.ownershipSignatureVerified, false);
    assert.equal(report.deviceEnrolled, false);
    assert.equal(report.transactionSubmitted, false);
    instance.listeners[event]!();
    assert.equal(instance.result.textContent, '');
  }
});

test('wallet detector waits for late injection and cleans up its listener', async () => {
  const instance = page(TESTNET_GENESIS, address, true);
  const pending = instance.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(instance.injectionListeners.size, 1);
  instance.inject();
  await pending;
  assert.equal(JSON.parse(instance.result.textContent).connectionChecked, true);
  assert.equal(instance.injectionListeners.size, 0);
});
