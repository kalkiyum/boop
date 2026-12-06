import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { accountHex } from './bundle-file.js';

/** Public testnet setup. Keys are named here but live only in ~/boop-secrets. */
export interface Config {
  sponsor: string;
  sponsorKeyFile: string;
  payTo: string;
  services: Record<string, { url: string; priceMicroCCD: string; description: string }>;
  supervisor: string;
  agents: Record<string, { wallet: string; keyFile: string; badge: string; payFrom?: 'wallet' | 'vault' }>;
  /** The Boop vault contract (contracts/vault), once deployed. */
  vault?: { index: string; subindex: string; module: string };
}

export function loadConfig(path = 'config/testnet.json'): Config {
  const config = JSON.parse(readFileSync(path, 'utf8')) as Config;
  accountHex(config.sponsor);
  accountHex(config.payTo);
  return config;
}

export function agentConfig(config: Config, agentId: string): Config['agents'][string] {
  const agent = Object.hasOwn(config.agents, agentId) ? config.agents[agentId] : undefined;
  if (!agent?.wallet) throw new Error(`No wallet configured for agent ${agentId} in config/testnet.json`);
  accountHex(agent.wallet);
  return agent;
}

/** Each process reads only its own key. The value is never logged or stored elsewhere. */
export function readSignKey(file: string): string {
  if (!/^[A-Za-z0-9-]+\.signkey$/.test(file)) throw new Error('Key files are plain names ending in .signkey');
  const key = readFileSync(`${homedir()}/boop-secrets/${file}`, 'utf8').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${file} is not a 32-byte hex signing key`);
  return key;
}
