import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { TESTNET_GENESIS } from '../packages/concordium/src/network.js';

const port = 8787;
const root = new URL('../tools/wallet-check/', import.meta.url);
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);
const config = JSON.stringify({
  genesis: TESTNET_GENESIS,
  expectedAccount: '4U4gvpxoctFBo6dQ6PvhoETdsNfPzWEnUpqH1AvaxRSowhYNMj',
});
const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  if (request.headers.host !== `127.0.0.1:${port}`) {
    response.writeHead(403).end('Use the printed loopback URL.'); return;
  }
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end(); return;
  }
  if (request.url === '/config.json') {
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(config); return;
  }
  const file = files.get(request.url ?? '');
  if (!file) { response.writeHead(404).end(); return; }
  try {
    const data = await readFile(new URL(file[0]!, root));
    response.writeHead(200, { 'Content-Type': file[1]! }).end(data);
  } catch {
    response.writeHead(500).end('Unable to load local check page.');
  }
});
server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log(`Boop read-only wallet check: http://127.0.0.1:${port}`));
