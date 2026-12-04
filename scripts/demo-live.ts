// One command for the live demo: npm run demo:live -- [auto|/dev/cu.PORT|wifi]
// Starts the paid data service and the supervisor, then opens the dashboard.
// Ctrl-C stops both. Keys stay with the processes that need them: the seller
// holds the fee sponsor's key, the supervisor holds none.
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { loadConfig } from '../packages/concordium/src/config.js';

const link = process.argv[2] ?? 'auto';
const dashboard = loadConfig().supervisor;
const children: ChildProcess[] = [];
let opened = false;
function start(name: string, args: string[], colour: number): void {
  const child = spawn('node_modules/.bin/tsx', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const tag = `\x1b[${colour}m${name.padEnd(10)}\x1b[0m`;
  for (const stream of [child.stdout!, child.stderr!]) {
    createInterface({ input: stream }).on('line', (line) => {
      console.log(`${tag} ${line}`);
      if (!opened && line.startsWith('Boop supervisor on ')) {
        opened = true;
        console.log(`\n  Dashboard: ${dashboard}\n`);
        if (process.platform === 'darwin') spawn('open', [dashboard], { stdio: 'ignore', detached: true }).unref();
      }
    });
  }
  child.on('close', (code) => {
    console.log(`${tag} stopped (${code})`);
    if (!stopping) { console.log('A demo process stopped; stopping the rest.'); stop(1); }
  });
}
let stopping = false;
function stop(code = 0): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGINT');
  setTimeout(() => process.exit(code), 1500).unref();
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
console.log(`Boop live demo: board over ${link === 'wifi' ? 'Wi-Fi only' : link === 'auto' ? 'USB (auto) and Wi-Fi if paired' : `${link} and Wi-Fi if paired`}`);
start('seller', ['scripts/seller.ts'], 36);
start('supervisor', ['scripts/supervisor.ts', link], 35);
