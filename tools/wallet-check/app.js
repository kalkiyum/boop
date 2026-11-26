const connect = document.querySelector('#connect');
const status = document.querySelector('#status');
const result = document.querySelector('#result');
let generation = 0;
let observedProvider;
function invalidate() {
  generation++;
  result.textContent = '';
  status.textContent = 'Wallet account or network changed. Run the check again.';
}
function detectProvider(timeout = 5000) {
  if (window.concordium) return Promise.resolve(window.concordium);
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('concordium#initialized', ready);
    };
    const ready = () => {
      if (!window.concordium) return;
      cleanup();
      resolve(window.concordium);
    };
    window.addEventListener('concordium#initialized', ready);
    timer = setTimeout(() => {
      cleanup();
      if (window.concordium) resolve(window.concordium);
      else reject(new Error('Wallet API not detected. Allow Concordium Wallet access to this site in Chrome extension settings, then reload this page.'));
    }, timeout);
    ready();
  });
}
connect.addEventListener('click', async () => {
  const current = ++generation;
  connect.disabled = true;
  result.textContent = '';
  status.textContent = 'Waiting for the wallet connection…';
  try {
    const response = await fetch('/config.json');
    if (!response.ok) throw new Error('Local configuration could not be loaded.');
    const config = await response.json();
    const provider = await detectProvider();
    if (observedProvider !== provider) {
      provider.on('accountChanged', invalidate);
      provider.on('accountDisconnected', invalidate);
      provider.on('chainChanged', invalidate);
      observedProvider = provider;
    }
    // A connection prompt is the only wallet action in this tool.
    const address = await provider.connect();
    if (!address) throw new Error('No account connected.');
    const genesis = await provider.getSelectedChain();
    if (genesis !== config.genesis) throw new Error('Network is not the expected Concordium Testnet. Select Testnet and reconnect.');
    const selected = await provider.getMostRecentlySelectedAccount();
    if (selected !== address) throw new Error('Account selection changed during the check. Reconnect.');
    if (address !== config.expectedAccount) throw new Error('Selected account differs from your previously verified funded account. Select that account and reconnect.');
    if (current !== generation) throw new Error('Wallet changed during the check. Run it again to confirm stable selection.');
    result.textContent = JSON.stringify({
      checkedAt: new Date().toISOString(), network: 'testnet', genesis, address,
      expectedAccountMatched: true, connectionChecked: true,
      ownershipSignatureVerified: false, deviceEnrolled: false,
      keyUpdateSupport: 'unverified', transactionSubmitted: false,
    }, null, 2);
    status.textContent = 'Connected to the expected testnet account. You can copy the public result below.';
  } catch (error) {
    result.textContent = '';
    status.textContent = error instanceof Error ? error.message : 'Wallet check failed.';
  } finally {
    connect.disabled = false;
  }
});
