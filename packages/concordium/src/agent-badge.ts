import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { BlockHash, ContractAddress, Parameter, ReceiveName, ReturnValue } from '@concordium/web-sdk';
import type { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { TESTNET_GENESIS } from './network.js';

// CIS-8004 badge of an agent, read straight from the node. The layout below was
// decoded from live testnet records (active, revoked, with metadata) and the
// write encodings match the registry service's own builders (see tests).
export const REGISTRY_INDEX = 12802;
export const REGISTRY = ContractAddress.create(REGISTRY_INDEX, 0);
export const CARD_MAX_BYTES = 65_536;

export interface BadgeRecord {
  tokenId: bigint;
  owner: string; // 32-byte hex
  uri?: string;
  cardHash?: string;
  wallet?: string; // 32-byte hex; the contract defaults it to the owner
  revoked: boolean;
}

function u32le(value: number): Buffer { const out = Buffer.alloc(4); out.writeUInt32LE(value); return out; }
function u64le(value: bigint): Buffer { const out = Buffer.alloc(8); out.writeBigUInt64LE(value); return out; }
/** CIS-2 TokenIdU64: length byte 8, then 8 little-endian bytes. */
export function tokenIdBytes(tokenId: bigint): Buffer { return Buffer.concat([Buffer.from([8]), u64le(tokenId)]); }

/** Decode `agentOf`: None, or the fields up to the revocation status. */
export function decodeAgentOf(bytes: Buffer): BadgeRecord | undefined {
  let at = 0;
  const take = (n: number): Buffer => {
    if (at + n > bytes.length) throw new Error('Truncated registry record');
    const out = bytes.subarray(at, at + n);
    at += n;
    return out;
  };
  const option = (): boolean => {
    const tag = take(1)[0];
    if (tag !== 0 && tag !== 1) throw new Error('Bad option tag in registry record');
    return tag === 1;
  };
  if (!option()) { if (at !== bytes.length) throw new Error('Trailing registry bytes'); return undefined; }
  if (take(1)[0] !== 8) throw new Error('Unexpected token id length');
  const tokenId = take(8).readBigUInt64LE();
  const owner = take(32).toString('hex');
  const uri = option() ? take(take(4).readUInt32LE()).toString('utf8') : undefined;
  const cardHash = option() ? take(32).toString('hex') : undefined;
  // Boop agents are native; refuse rather than misread an external reference.
  if (option()) throw new Error('Agents with an external reference are not supported');
  const wallet = option() ? take(32).toString('hex') : undefined;
  const status = take(1)[0];
  if (status !== 0 && status !== 1) throw new Error('Unknown registry status');
  take(8); // registered_at
  return {
    tokenId, owner, revoked: status === 1,
    ...(uri === undefined ? {} : { uri }), ...(cardHash === undefined ? {} : { cardHash }), ...(wallet === undefined ? {} : { wallet }),
  };
}

async function invoke(
  client: Pick<ConcordiumGRPCNodeClient, 'invokeContract'>, method: string, parameter: Buffer, block?: BlockHash.Type,
): Promise<Buffer> {
  const result = await client.invokeContract({
    contract: REGISTRY, method: ReceiveName.fromString(`CIS-8004.${method}`), parameter: Parameter.fromHexString(parameter.toString('hex')),
  }, block);
  if (result.tag !== 'success' || !result.returnValue) throw new Error(`Registry ${method} failed`);
  return Buffer.from(ReturnValue.toHexString(result.returnValue), 'hex');
}

export async function readBadge(
  client: Pick<ConcordiumGRPCNodeClient, 'invokeContract'>, tokenId: bigint, block?: BlockHash.Type,
): Promise<BadgeRecord | undefined> {
  const record = decodeAgentOf(await invoke(client, 'agentOf', tokenIdBytes(tokenId), block));
  if (record && record.tokenId !== tokenId) throw new Error('Registry returned another agent');
  return record;
}

export async function readWalletNonce(
  client: Pick<ConcordiumGRPCNodeClient, 'invokeContract'>, tokenId: bigint, block?: BlockHash.Type,
): Promise<bigint> {
  const bytes = await invoke(client, 'getAgentWalletNonce', tokenIdBytes(tokenId), block);
  if (bytes.length !== 9 || bytes[0] !== 1) throw new Error('No such agent');
  return bytes.readBigUInt64LE(1);
}

export function cardHash(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }

export type BadgeResult = 'ok' | 'badge_missing' | 'badge_revoked' | 'badge_owner_mismatch' | 'badge_wallet_mismatch'
  | 'card_not_anchored' | 'card_unavailable' | 'card_mismatch' | 'card_wrong_agent';

/**
 * Seller-side identity check: the badge named in the device-signed leaf is
 * active, owned by the bundle owner, pays from the leaf's wallet, and its
 * hosted Agent Card is byte-for-byte what the owner anchored on chain.
 */
export async function checkBadge(
  record: BadgeRecord | undefined, expected: { owner: string; wallet: string }, fetchCard: (uri: string) => Promise<Uint8Array>,
): Promise<BadgeResult> {
  if (!record) return 'badge_missing';
  if (record.revoked) return 'badge_revoked';
  if (record.owner !== expected.owner) return 'badge_owner_mismatch';
  if (record.wallet !== expected.wallet) return 'badge_wallet_mismatch';
  if (!record.uri || !record.cardHash) return 'card_not_anchored';
  let bytes: Uint8Array;
  try { bytes = await fetchCard(record.uri); } catch { return 'card_unavailable'; }
  if (cardHash(bytes) !== record.cardHash) return 'card_mismatch';
  // The hash alone does not stop one agent anchoring another agent's card.
  try {
    const card = JSON.parse(Buffer.from(bytes).toString('utf8')) as { registrations?: { agentId?: unknown; agentRegistry?: unknown }[] };
    const registry = `ccd:${TESTNET_GENESIS.slice(0, 32)}:${REGISTRY_INDEX}.0`;
    const listed = Array.isArray(card.registrations) && card.registrations.some((r) =>
      r?.agentRegistry === registry && BigInt(r.agentId as number) === record.tokenId);
    return listed ? 'ok' : 'card_wrong_agent';
  } catch { return 'card_wrong_agent'; }
}

const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2002::', 16], ['2001::', 32]] as const) PRIVATE.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]!);
  if (family === 6 && /^::ffff:/i.test(address)) return false; // hex-form mapped address
  return !PRIVATE.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * agent_uri is chosen by whoever registered the agent, so the fetch is https
 * only, resolves to a public address that is then pinned for the connection,
 * follows no redirect and is bounded in size and time.
 */
export async function fetchAgentCard(uri: string): Promise<Uint8Array> {
  const url = new URL(uri);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Agent card must be plain https');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) throw new Error('Agent card host is not public');
  const pinned: LookupFunction = (_host, options, callback) => {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  };
  return new Promise<Uint8Array>((resolve, reject) => {
    const req = request(url, { lookup: pinned, headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) }, (res) => {
      if (res.statusCode !== 200) { res.destroy(); reject(new Error(`Agent card HTTP ${res.statusCode}`)); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > CARD_MAX_BYTES) { res.destroy(); reject(new Error('Agent card too large')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

// ---- Write encodings (owner account signs the transaction) ----
function option(value: Buffer | undefined): Buffer { return value ? Buffer.concat([Buffer.from([1]), value]) : Buffer.from([0]); }
function text(value: string): Buffer { const bytes = Buffer.from(value, 'utf8'); return Buffer.concat([u32le(bytes.length), bytes]); }
function hash32(value: string): Buffer {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error('Expected a 32-byte hex value');
  return Buffer.from(value, 'hex');
}

export function encodeRegister(uri?: string, hash?: string): Buffer {
  return Buffer.concat([
    option(uri === undefined ? undefined : text(uri)), option(hash === undefined ? undefined : hash32(hash)),
    Buffer.from([0]), u32le(0), // no external reference, no metadata
  ]);
}

export function encodeSetAgentUri(tokenId: bigint, uri: string, hash: string): Buffer {
  return Buffer.concat([tokenIdBytes(tokenId), option(text(uri)), option(hash32(hash))]);
}

/** 162 bytes the new wallet's own key signs; the contract checks owner, nonce and deadline. */
export function walletProofBytes(p: { tokenId: bigint; owner: string; wallet: string; nonce: bigint; deadlineMs: bigint }): Buffer {
  return Buffer.concat([
    Buffer.from('CIS-8004/v1/setAgentWallet', 'ascii'), u64le(p.tokenId), hash32(p.owner), hash32(p.wallet), u64le(p.nonce), u64le(p.deadlineMs),
    u64le(BigInt(REGISTRY_INDEX)), u64le(0n), Buffer.from(TESTNET_GENESIS, 'hex'),
  ]);
}

export function encodeSetAgentWallet(p: { tokenId: bigint; wallet: string; deadlineMs: bigint; signature: string }): Buffer {
  if (!/^[0-9a-f]{128}$/.test(p.signature)) throw new Error('Expected a 64-byte hex signature');
  const signatures = Buffer.concat([Buffer.from([1, 0, 1, 0, 0]), Buffer.from(p.signature, 'hex')]); // {0: {0: Ed25519}}
  return Buffer.concat([tokenIdBytes(p.tokenId), hash32(p.wallet), u64le(p.deadlineMs), u32le(signatures.length), signatures]);
}

/** Token id from the Registered event (tag 240) emitted by `register`. */
export function tokenIdFromRegistered(event: Buffer): bigint | undefined {
  return event[0] === 240 && event.length >= 10 && event[1] === 8 ? event.readBigUInt64LE(2) : undefined;
}

// ---- Concordium's Agent Registry MCP server (second opinion on the badge) ----
export const REGISTRY_MCP = 'https://agent-registry-mcp.concordium.com/mcp';

export type RegistryVerdict = 'ok' | 'registry_badge_invalid' | 'registry_unavailable';

type McpCall = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

/** One tools/call to the MCP server over streamable HTTP (JSON reply); returns the tool's JSON result. */
export const callRegistryMcp: McpCall = async (tool, args) => {
  const response = await fetch(REGISTRY_MCP, {
    method: 'POST', signal: AbortSignal.timeout(8_000),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
  });
  if (!response.ok) throw new Error(`Registry MCP HTTP ${response.status}`);
  let text = await response.text();
  if (!text.trimStart().startsWith('{')) text = text.split('\n').find((l) => l.startsWith('data:'))?.slice(5) ?? ''; // SSE framing
  const reply = JSON.parse(text) as { result?: { isError?: boolean; content?: { text?: string }[] } };
  const body = reply.result?.content?.[0]?.text;
  if (!body || reply.result?.isError) throw new Error(`Registry MCP ${tool} failed`);
  return JSON.parse(body);
};

/**
 * Asks Concordium's Agent Registry MCP server whether the agent's "Verified by
 * Concordium" badge is valid (on-chain record, card hash, badge extension).
 * Our own checkBadge stays the gate; this adds the registry's verdict. An
 * explicit "invalid" refuses; an unreachable server is reported, not fatal.
 */
export function createRegistryChecker(call: McpCall = callRegistryMcp, now = () => Date.now(), ttlMs = 60_000) {
  const addresses = new Map<bigint, string>();
  const cache = new Map<bigint, { at: number; verdict: RegistryVerdict }>();
  return async function registryBadge(tokenId: bigint): Promise<RegistryVerdict> {
    const hit = cache.get(tokenId);
    if (hit && now() - hit.at < ttlMs) return hit.verdict;
    let verdict: RegistryVerdict;
    try {
      let address = addresses.get(tokenId);
      if (!address) {
        const t = await call('token_address', { contract_index: REGISTRY_INDEX, contract_subindex: 0, token_id: tokenId.toString(), network: 'testnet' }) as { token_address?: unknown };
        if (typeof t.token_address !== 'string') throw new Error('No token address');
        address = t.token_address;
        addresses.set(tokenId, address);
      }
      const check = await call('check_badge', { id: address, network: 'testnet' }) as { token_id?: unknown; badge_valid?: unknown };
      if (String(check.token_id) !== tokenId.toString()) throw new Error('Registry answered for another agent');
      verdict = check.badge_valid === true ? 'ok' : 'registry_badge_invalid';
    } catch { verdict = 'registry_unavailable'; }
    if (verdict !== 'registry_unavailable') cache.set(tokenId, { at: now(), verdict });
    return verdict;
  };
}
