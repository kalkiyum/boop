// Official network identifier: https://namespaces.chainagnostic.org/ccd/caip2
export const TESTNET_GENESIS = '4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796';
export const TESTNET_HOST = 'grpc.testnet.concordium.com';
export const TESTNET_PORT = 20000;

export function assertTestnet(genesisHash: string): void {
  if (genesisHash !== TESTNET_GENESIS) {
    throw new Error('Node genesis does not match pinned Concordium testnet; refusing to continue');
  }
}
