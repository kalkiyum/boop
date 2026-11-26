import { BlockHash, ContractAddress, ModuleReference, Parameter, ReceiveName, ReturnValue } from '@concordium/web-sdk';
import type { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';

// From the official registry MCP contract_info tool for testnet, November 27, 2026.
export const REGISTRY_SOURCE = 'https://agent-registry-mcp.concordium.com/mcp';
const contracts = [
  {
    name: 'CIS-8004',
    index: 12802,
    module: '0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb',
    standards: ['CIS-0', 'CIS-2', 'CIS-8004'],
  },
  {
    name: 'CIS-8',
    index: 12801,
    module: '3236c12fade1b559935906df2e0e43a372234eac5d40599d6e6cb12cdd6b9afd',
    standards: ['CIS-0', 'CIS-8'],
  },
] as const;

export async function checkTestnetRegistry(
  client: Pick<ConcordiumGRPCNodeClient, 'getInstanceInfo' | 'invokeContract'>,
  finalizedBlock: BlockHash.Type,
) {
  return Promise.all(contracts.map(async ({ name, index, module, standards }) => {
    const contract = ContractAddress.create(index, 0);
    const info = await client.getInstanceInfo(contract, finalizedBlock);
    const sourceModule = ModuleReference.toHexString(info.sourceModule);
    if (info.version !== 1 || info.name.toString() !== `init_${name}` || sourceModule !== module) {
      throw new Error(`Unexpected ${name} instance at ${contract} on testnet`);
    }

    // CIS-0 lists are prefixed with a little-endian uint16 count.
    // Each identifier has a one-byte length. A direct support result is 0x01.
    const count = Buffer.alloc(2);
    count.writeUInt16LE(standards.length);
    const parameter = Buffer.concat([
      count,
      ...standards.map((standard) => Buffer.concat([Buffer.from([standard.length]), Buffer.from(standard, 'ascii')])),
    ]);
    const result = await client.invokeContract({
      contract,
      method: ReceiveName.fromString(`${name}.supports`),
      parameter: Parameter.fromHexString(parameter.toString('hex')),
    }, finalizedBlock);
    const expected = Buffer.concat([count, Buffer.alloc(standards.length, 1)]).toString('hex');
    if (result.tag !== 'success' || !result.returnValue || ReturnValue.toHexString(result.returnValue) !== expected) {
      throw new Error(`Unexpected CIS-0 response from ${name} at ${contract}`);
    }
    return { name, index, subindex: 0, sourceModule, supportedStandards: standards };
  }));
}
