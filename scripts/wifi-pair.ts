// Pair the board with your Wi-Fi, over USB only:
//   npm run wifi:pair -- auto|/dev/cu.PORT|supervisor "Wi-Fi name"
//   npm run wifi:pair -- auto|/dev/cu.PORT|supervisor --key-only
//   npm run wifi:pair -- auto|/dev/cu.PORT|supervisor --host NAME PORT | --host -
//   npm run wifi:pair -- auto|/dev/cu.PORT|supervisor --clear
// --host makes the board connect to a supervisor at a fixed address (one not
// on its network, e.g. an always-on machine) instead of finding it by beacon.
// --key-only pairs this laptop and keeps the network the board already has
// (set from its setup hotspot), so no Wi-Fi password is needed here.
// The password is asked without echo (or read from BOOP_WIFI_PASS); an empty
// one means an open network. It goes to the board and nowhere else. A random
// pairing key is kept in ~/boop-secrets/wifi-pair.key and given to the board,
// so only this laptop can drive it over Wi-Fi. It cannot move funds: every
// payment still needs the board's own checks and, above the countdown tier,
// the owner's hold.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { openDevice } from './device.js';
import { readWifiKey, WIFI_KEY_FILE } from './transport.js';

const [port, ssid, hostName, hostPort] = process.argv.slice(2);
if (!port || !ssid) throw new Error('Usage: npm run wifi:pair -- auto|/dev/cu.PORT|supervisor "Wi-Fi name" | --key-only | --host NAME PORT | --clear');

function askHidden(question: string): Promise<string> {
  if (process.env.BOOP_WIFI_PASS !== undefined) return Promise.resolve(process.env.BOOP_WIFI_PASS);
  if (!process.stdin.isTTY) throw new Error('No terminal to ask the password in: set BOOP_WIFI_PASS or run this in your own terminal');
  return new Promise((resolve) => {
    process.stderr.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    let value = '';
    const onData = (chunk: Buffer) => {
      for (const c of chunk.toString('utf8')) {
        if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); process.stderr.write('\n'); resolve(value); return; }
        if (c === '\u0003') process.exit(130);
        if (c === '\u007f') value = value.slice(0, -1);
        else value += c;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function main(): Promise<void> {
  let command: string;
  const newKey = (): Buffer => {
    let key = readWifiKey();
    if (!key) {
      key = randomBytes(32);
      mkdirSync(dirname(WIFI_KEY_FILE), { recursive: true, mode: 0o700 });
      writeFileSync(WIFI_KEY_FILE, `${key.toString('hex')}\n`, { mode: 0o600 });
      chmodSync(WIFI_KEY_FILE, 0o600);
      console.error(`New pairing key saved to ${WIFI_KEY_FILE}`);
    }
    return key;
  };
  if (ssid === '--clear') command = 'wifi-clear';
  else if (ssid === '--host') {
    if (hostName === '-') command = 'wifi-host -';
    else {
      if (!hostName || !/^[A-Za-z0-9.-]{1,63}$/.test(hostName) || !/^\d{1,5}$/.test(hostPort ?? '') || Number(hostPort) < 1 || Number(hostPort) > 65535)
        throw new Error('Usage: --host NAME PORT (name or IPv4 address), or --host - for the beacon on the same network');
      command = `wifi-host ${hostName} ${Number(hostPort)}`;
    }
  }
  else if (ssid === '--key-only') command = `wifi-key ${newKey().toString('hex')}`;
  else {
    const name = Buffer.from(ssid!, 'utf8');
    if (name.length < 1 || name.length > 32) throw new Error('Wi-Fi name must be 1 to 32 bytes');
    const password = Buffer.from(await askHidden(`Password for "${ssid}" (empty for an open network): `), 'utf8');
    if (password.length && (password.length < 8 || password.length > 63)) throw new Error('A WPA password is 8 to 63 characters');
    command = `wifi-set ${name.toString('hex')} ${password.length ? password.toString('hex') : '-'} ${newKey().toString('hex')}`;
  }
  const device = openDevice(port!, undefined, () => undefined);
  await device.waitConnected(20_000);
  // The password must never travel over Wi-Fi: lines there are tagged, not encrypted.
  const link = device.links();
  if (link.via !== 'usb' && !(link.via === 'relay' && link.detail === 'via supervisor (usb)')) {
    device.close();
    throw new Error('Wi-Fi settings go only over USB, and the board is not linked over USB: plug it in and retry.');
  }
  const reply = await device.exchange(5000, (line) => (/^BOOP_WIFI (saved|cleared)|^BOOP_ERROR /.test(line) ? line : undefined), command);
  if (!reply) throw new Error('No answer from the board');
  if (reply === 'BOOP_ERROR usb_only') throw new Error('The board is linked over Wi-Fi: Wi-Fi settings change only over USB. Plug it in and retry.');
  if (reply.startsWith('BOOP_ERROR')) throw new Error(`Board refused: ${reply}`);
  if (ssid === '--clear') { console.log('Wi-Fi cleared on the board. The pairing key stays on this laptop.'); device.close(); return; }
  if (ssid === '--host') { console.log(hostName === '-' ? 'The board finds the supervisor by beacon on its network again.' : `The board now connects to ${hostName}:${hostPort}. Run the supervisor there with the same pairing key (${WIFI_KEY_FILE}).`); device.close(); return; }
  console.error(ssid === '--key-only' ? 'Pairing key saved on the board.' : `Saved on the board. Joining "${ssid}"…`);
  const joined = await device.exchange(25_000, (line) => (/^BOOP_WIFI (linked|dropped)/.test(line) ? line : undefined), '');
  device.close();
  console.log(joined?.startsWith('BOOP_WIFI linked')
    ? `Board linked over Wi-Fi (${joined.slice(17)}). You can unplug USB.`
    : 'Saved. Start the supervisor (npm run demo:live) on this laptop, on the same network: the board connects within a few seconds. The OLED shows "WiFi linked".');
}
main().then(() => process.exit(0), (error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
