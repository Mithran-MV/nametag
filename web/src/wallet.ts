import { createPublicClient, createWalletClient, custom, type EIP1193Provider, type Hash, type WalletClient } from "viem";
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

/**
 * Waits until `hash`, or the sped-up copy the wallet sent in its place, is in a block. It never gives up on its
 * own, so the page keeps the step busy and cannot offer to send it again while it is pending. A cancel, or a
 * different transaction in its place, throws: viem would otherwise return that transaction's receipt as if it
 * were this one. Returns the receipt of what actually landed (its hash differs after a speed-up).
 */
export async function waitMined(pub: Clients["pub"], hash: Hash, what: string) {
  let reason: string | undefined;
  const r = await pub.waitForTransactionReceipt({
    hash,
    timeout: 0,
    onReplaced: (x) => {
      reason = x.reason;
    },
  });
  if (reason && reason !== "repriced")
    throw new Error(`The ${what} was ${reason === "cancelled" ? "cancelled" : "replaced by another transaction"} in your wallet, so nothing was saved. Try the step again.`);
  if (r.status !== "success") throw new Error(`The ${what} reverted: ${r.transactionHash}`);
  return r;
}
