import { createPublicClient, createWalletClient, custom, type EIP1193Provider, type WalletClient } from "viem";
import { sepolia } from "viem/chains";

/** The visitor's own browser wallet, on Sepolia: it signs; reads go through the same provider. */
export function makeClients(provider: EIP1193Provider) {
  const transport = custom(provider);
  return { wallet: createWalletClient({ chain: sepolia, transport }), pub: createPublicClient({ chain: sepolia, transport }) };
}
export type Clients = ReturnType<typeof makeClients>;

/** Asks the wallet to switch to Sepolia if it is on another network; viem refuses to send there anyway. */
export async function onSepolia(wallet: WalletClient) {
  if ((await wallet.getChainId()) !== sepolia.id) await wallet.switchChain({ id: sepolia.id });
}

/** The margin the fleet adds to a node's gas estimate (agents/src/pool.ts): the hook can do more work at send time. */
export const withMargin = (estimate: bigint) => estimate + estimate / 5n + 600_000n;
