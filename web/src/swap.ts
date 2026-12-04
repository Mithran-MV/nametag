import { encodeAbiParameters, parseEventLogs, type Address, type Hash, type Hex } from "viem";
import { sepolia } from "viem/chains";

import { hookAbi, managerAbi, swapTestAbi, tokenAbi } from "../../agents/src/abi.ts";
import { api, type Status, type Tier } from "./api.ts";
import { waitMined, withMargin, type Clients } from "./wallet.ts";

export type SwapResult = { hash: Hash; tier: Tier; fee: number; amountIn: bigint; amountOut: bigint; lpFee: bigint };

const LIMIT_BPS = 200; // accept at most a 2% price move
export const MIN_SWAP = 1_000_000n; // 1 ntUSD: the hook's minAmount0 on this pool
export const MAX_SWAP = 1_000_000_000n; // 1,000 ntUSD: a page limit, so one visitor cannot drain the test pool's depth

/**
 * One swap of `amount` ntUSD (6 decimals) for ntETH from the visitor's own wallet. `identity` is the namehash
 * of an enrolled name, or undefined to swap with no name. Approves exactly `amount` if the allowance is short.
 */
export async function swapFromWallet(opts: {
  account: Address;
  clients: Clients;
  status: Status;
  amount: bigint;
  identity?: Hex;
  say: (phase?: string) => void;
  /** Each transaction's hash as soon as the wallet sends it, so the page can link it while it waits. */
  onSent?: (hash: Hash) => void;
}): Promise<SwapResult> {
  const { account, clients, status, amount, identity, say, onSent } = opts;
  const { wallet, pub } = clients;
  if ((await wallet.getChainId()) !== sepolia.id) await wallet.switchChain({ id: sepolia.id });
  const { poolKey, contracts } = status;
  const have = await pub.readContract({ address: contracts.ntUSD, abi: tokenAbi, functionName: "balanceOf", args: [account] });
  if (have < amount) throw new Error("This wallet holds less ntUSD than that. Get free test tokens first.");
  let approved = false;
  const allowance = await pub.readContract({ address: contracts.ntUSD, abi: tokenAbi, functionName: "allowance", args: [account, contracts.poolSwapTest] });
  if (allowance < amount) {
    say("Approve the ntUSD for the swap router in your wallet.");
    const hash = await wallet.writeContract({ account, address: contracts.ntUSD, abi: tokenAbi, functionName: "approve", args: [contracts.poolSwapTest, amount] });
    onSent?.(hash);
    say("Waiting for the approval to land on Sepolia.");
    await waitMined(pub, hash, "approval");
    approved = true;
  }
  const sqrtPriceX96 = BigInt((await api.status()).pool.sqrtPriceX96);
  const hookData = identity ? encodeAbiParameters([{ type: "bytes32" }], [identity]) : "0x";
  const args = [
    poolKey,
    { zeroForOne: true, amountSpecified: -amount, sqrtPriceLimitX96: limitFor(sqrtPriceX96) },
    { takeClaims: false, settleUsingBurn: false },
    hookData,
  ] as const;
  say("Asking the hook for your price.");
  // The hook may write the block's price snapshot and grade queued trades on this swap, which a bare
  // estimate on the latest block does not see: the same margin the fleet uses (agents/src/pool.ts).
  const estimate = await pub.estimateContractGas({ account, address: contracts.poolSwapTest, abi: swapTestAbi, functionName: "swap", args });
  say("Confirm the swap in your wallet.");
  let sent: Hash;
  try {
    sent = await wallet.writeContract({ account, address: contracts.poolSwapTest, abi: swapTestAbi, functionName: "swap", args, gas: withMargin(estimate) });
  } catch (e) {
    // The approval is on chain by now, so "nothing was sent" would be wrong.
    if (approved && /user (rejected|denied)|rejected the request/i.test(e instanceof Error ? e.message : String(e)))
      throw new Error("You cancelled the swap in your wallet. Your approval landed, so the next try asks only for the swap.");
    throw e;
  }
  onSent?.(sent);
  say("Sent. Waiting for Sepolia to include it, usually about 12 seconds.");
  const r = await waitMined(pub, sent, "swap");
  const hash = r.transactionHash;
  const [priced] = parseEventLogs({ abi: hookAbi, eventName: "SwapPriced", logs: r.logs });
  const [sw] = parseEventLogs({ abi: managerAbi, eventName: "Swap", logs: r.logs });
  if (!priced || !sw) throw new Error(`No priced swap in ${hash}`);
  const tier = (["ANON", "PROBATION", "VERIFIED", "TRUSTED", "BLOCKED"] as const)[priced.args.tier];
  const amountIn = -sw.args.amount0;
  say(undefined);
  return { hash, tier, fee: priced.args.fee, amountIn, amountOut: sw.args.amount1, lpFee: (amountIn * BigInt(priced.args.fee) + 999_999n) / 1_000_000n };
}

/** The sqrt price after a 2% move against a seller of ntUSD, as agents/src/pool.ts computes it. */
function limitFor(sqrtPriceX96: bigint): bigint {
  const MIN = 4295128740n;
  const scaled = (sqrtPriceX96 * BigInt(Math.round(Math.sqrt(1 - LIMIT_BPS / 10_000) * 1e9))) / 1_000_000_000n;
  return scaled <= MIN ? MIN : scaled;
}

/** "250.5" ntUSD to base units (6 decimals), or null when it is not a plain positive amount. */
export function parseUsd(input: string): bigint | null {
  const m = /^\s*(\d{1,9})(?:\.(\d{0,6}))?\s*$/.exec(input);
  if (!m) return null;
  const v = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  return v > 0n ? v : null;
}
