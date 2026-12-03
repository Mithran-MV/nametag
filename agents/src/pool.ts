/**
 * The Nametag pool on Sepolia, as the agents and the keeper see it: addresses from the deployments
 * file, the ABIs they call, and one `swap` that every fleet agent uses (SPEC section 3, agents/).
 * Agents swap through PoolSwapTest from their own account, so the hook's submitter is `tx.origin`.
 */
import {
  decodeErrorResult,
  encodeAbiParameters,
  namehash,
  parseAbi,
  parseEventLogs,
  type Address,
  type Hash,
  type Hex,
  type TransactionReceipt,
} from "viem";

import { readDeployments, type Pool } from "../../ens/src/deployments.ts";
import { MAX_GAS_PRICE, publicClient, walletFor } from "../../ens/src/env.ts";
import { checkCaps, recordUse, type Label } from "./caps.ts";

export const d = readDeployments();
if (!d.nametag?.pool) throw new Error("no pool in deployments/sepolia.json: run script/Deploy.s.sol first");
export const pool: Pool = d.nametag.pool;

export const USD_DECIMALS = 6; // ntUSD, token0
export const ETH_DECIMALS = 18; // ntETH, token1
if (pool.currency0.toLowerCase() !== pool.ntUSD.toLowerCase()) throw new Error("expected ntUSD to be token0");

export const poolKey = {
  currency0: pool.currency0,
  currency1: pool.currency1,
  fee: pool.fee,
  tickSpacing: pool.tickSpacing,
  hooks: pool.hook,
} as const;

/** TickMath.MIN_SQRT_PRICE + 1 and MAX_SQRT_PRICE - 1 (v4-core). */
const MIN_PRICE_LIMIT = 4295128740n;
const MAX_PRICE_LIMIT = 1461446703485210103287273052203988822378723970341n;

export const Tier = ["ANON", "PROBATION", "VERIFIED", "TRUSTED", "BLOCKED"] as const; // the hook's enum order; BLOCKED only comes from quote()

export const hookAbi = parseAbi([
  "struct AgentInfo { address account; uint256 agentId; bool enrolled; bool blocked; int32 score; uint32 graded; uint128 allowance0; uint128 pending0; }",
  "struct Params { uint24 feeAnon; uint24 feeBase; uint24 feeTrusted; uint32 W; uint16 thetaBps; uint8 K; uint32 M; int32 GOOD; int32 FLOOR; int32 REWARD; int32 PENALTY; int32 scoreMax; uint32 C; uint32 R; uint128 minAmount0; }",
  "function params() view returns (Params)",
  "function enroll(bytes dnsName, address account, uint256 agentId) returns (bytes32)",
  "function refresh(bytes32 node)",
  "function checkpoint()",
  "function grade(uint256 max) returns (uint256)",
  "function agentOf(bytes32 node) view returns (AgentInfo)",
  "function nodeOf(address account) view returns (bytes32)",
  "function quote(bytes32 node, uint256 amount0) view returns (uint8 tier, uint24 fee)",
  "function pendingCount() view returns (uint256)",
  "function snapCount() view returns (uint256)",
  "function blockedNode(bytes32 node) view returns (bool)",
  "event Enrolled(bytes32 indexed node, address indexed account, uint256 agentId)",
  "event Unenrolled(bytes32 indexed node)",
  "event SwapPriced(bytes32 indexed node, uint8 tier, uint24 fee, uint128 amount0)",
  "event Graded(bytes32 indexed node, bool toxic, int32 score, uint32 graded, uint128 allowance)",
  "event GradeExpired(bytes32 indexed node)",
  "event AgentBlocked(bytes32 indexed node)",
  "error AgentBlocked(bytes32 node)",
  "error NotTheAccount()",
  "error NameNotResolved()",
  "error RegistryLinkMissing()",
  "error AgentNotOwned()",
  "error BackLinkMissing()",
  "error PreviouslyBlocked()",
  "error Locked()",
  "error OutOfGas()",
]);

/** PoolManager's Swap event and the wrapper it reverts with when a hook reverts (v4-core). */
export const managerAbi = parseAbi([
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
  "error WrappedError(address target, bytes4 selector, bytes reason, bytes details)",
  "error HookCallFailed()",
]);

export const stateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getFeeGrowthGlobals(bytes32 poolId) view returns (uint256 feeGrowthGlobal0, uint256 feeGrowthGlobal1)",
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
]);

export const tokenAbi = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
]);

export const swapTestAbi = [
  {
    type: "function",
    name: "swap",
    stateMutability: "payable",
    inputs: [
      {
        name: "key",
        type: "tuple",
        components: [
          { name: "currency0", type: "address" },
          { name: "currency1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "hooks", type: "address" },
        ],
      },
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "zeroForOne", type: "bool" },
          { name: "amountSpecified", type: "int256" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
      {
        name: "testSettings",
        type: "tuple",
        components: [
          { name: "takeClaims", type: "bool" },
          { name: "settleUsingBurn", type: "bool" },
        ],
      },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [{ name: "delta", type: "int256" }],
  },
] as const;

/**
 * Gas limit for a call into the hook. The node estimates on top of the latest block, where that block's
 * price snapshot may already be written, but the transaction lands in a later block where it may be the
 * first touch: it then writes the snapshot and grades up to K queued trades. On Sepolia that is about
 * 130k more for the snapshot alone (a checkpoint estimated at 48k used 176k), so a bare estimate runs out
 * of gas. Unused gas is not charged.
 */
export function withMargin(estimate: bigint): bigint {
  return estimate + estimate / 5n + 600_000n;
}

/** No transaction pays more than this per gas (env.ts): checked before sending, set as `maxFeePerGas`. */
export { MAX_GAS_PRICE };
/** The largest price move a swap may accept, in basis points. */
export const MAX_LIMIT_BPS = 500;

export function nodeOf(name: string): Hex {
  return namehash(name);
}

export async function slot0() {
  const [sqrtPriceX96, tick] = await publicClient.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [pool.poolId] });
  return { sqrtPriceX96, tick };
}

/** ntUSD base units (6 decimals) per 1 ntETH, from the pool price; for logs and the cap check. */
export function usdPerEth(sqrtPriceX96: bigint): number {
  const p = Number(sqrtPriceX96) / 2 ** 96; // sqrt(ntETH base units per ntUSD base unit)
  return 1e18 / (p * p) / 1e6;
}

export function fmt(amount: bigint, decimals: number, digits = 4): string {
  const s = (Number(amount) / 10 ** decimals).toFixed(digits);
  return s.replace(/\.?0+$/, "");
}

export type SwapResult = {
  label: string;
  hash: Hash;
  block: bigint;
  ok: boolean;
  identity: boolean;
  tier?: (typeof Tier)[number];
  fee?: number; // hundredths of a bip
  amount0?: bigint; // ntUSD base units, 6 decimals, |delta|
  amount1?: bigint; // ntETH base units, 18 decimals, |delta|
  tokenIn?: "ntUSD" | "ntETH";
  amountIn?: bigint; // base units of tokenIn
  lpFee?: bigint; // base units of tokenIn: amountIn x fee / 1e6, rounded up
  revert?: string;
  gasUsed: bigint;
};

/**
 * One swap from the agent's own account. The side named is always ntUSD (token0), so the hook's amount0
 * estimate is exact: exact input when selling ntUSD (`zeroForOne`), exact output when buying it.
 * `limitBps` (required, at most MAX_LIMIT_BPS) bounds the price move, so it also bounds what an
 * exact-output swap can spend of the other token; a partial fill stops at the limit. `identity` puts the
 * agent's node in hookData. `expectRevert` sends with a fixed gas limit and no estimate, so a refused
 * swap lands on chain. Every transaction carries `maxFeePerGas = MAX_GAS_PRICE`.
 */
export async function swap(opts: {
  label: Label;
  key: Hex;
  zeroForOne: boolean;
  usd: bigint; // ntUSD base units, 6 decimals
  identity?: Hex;
  limitBps: number;
  expectRevert?: boolean;
}): Promise<SwapResult> {
  const wallet = walletFor(opts.key);
  const me = wallet.account.address;
  checkCaps(opts.label, opts.usd);
  if (!(opts.limitBps > 0 && opts.limitBps <= MAX_LIMIT_BPS)) throw new Error(`limitBps must be in (0, ${MAX_LIMIT_BPS}]`);
  const gasPrice = await publicClient.getGasPrice();
  if (gasPrice > MAX_GAS_PRICE) throw new Error(`gas price ${gasPrice} wei is above the agents' ceiling ${MAX_GAS_PRICE}`);

  const { sqrtPriceX96 } = await slot0();
  const limit = priceLimit(sqrtPriceX96, opts.zeroForOne, opts.limitBps);
  const params = {
    zeroForOne: opts.zeroForOne,
    amountSpecified: opts.zeroForOne ? -opts.usd : opts.usd,
    sqrtPriceLimitX96: limit,
  };
  const hookData = opts.identity ? encodeAbiParameters([{ type: "bytes32" }], [opts.identity]) : "0x";
  await ensureAllowance(wallet, opts.zeroForOne ? pool.ntUSD : pool.ntETH, opts.zeroForOne ? opts.usd : ethFor(opts.usd, sqrtPriceX96));

  const args = [poolKey, params, { takeClaims: false, settleUsingBurn: false }, hookData] as const;
  let gas = 2_000_000n;
  if (!opts.expectRevert) {
    try {
      gas = withMargin(await publicClient.estimateContractGas({ account: wallet.account, address: d.uniswap.poolSwapTest, abi: swapTestAbi, functionName: "swap", args }));
    } catch (e) {
      throw new Error(`${opts.label}: the swap would revert (${decodeRevert(e)}); not sent`);
    }
  }
  // Counted before sending: a send that fails after the node accepted the transaction still counts.
  recordUse(opts.label, opts.usd);
  const hash: Hash = await wallet.writeContract({ address: d.uniswap.poolSwapTest, abi: swapTestAbi, functionName: "swap", args, gas, maxFeePerGas: MAX_GAS_PRICE });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  const result: SwapResult = { label: opts.label, hash, block: r.blockNumber, ok: r.status === "success", identity: !!opts.identity, gasUsed: r.gasUsed };
  if (!result.ok) {
    result.revert = await revertReason(me, args, r);
    return result;
  }
  Object.assign(result, readSwap(r, opts.zeroForOne));
  return result;
}

/** The sqrt price after a move of `limitBps` against the swapper, within v4's bounds. */
export function priceLimit(sqrtPriceX96: bigint, zeroForOne: boolean, limitBps: number): bigint {
  const scaled = (sqrtPriceX96 * BigInt(Math.round(Math.sqrt(1 + (zeroForOne ? -limitBps : limitBps) / 10_000) * 1e9))) / 1_000_000_000n;
  if (scaled <= MIN_PRICE_LIMIT) return MIN_PRICE_LIMIT;
  if (scaled >= MAX_PRICE_LIMIT) return MAX_PRICE_LIMIT;
  return scaled;
}

/** ntETH base units worth `usd` ntUSD base units at the pool price, plus 5% for price impact and fees. */
function ethFor(usd: bigint, sqrtPriceX96: bigint): bigint {
  const priceX192 = sqrtPriceX96 * sqrtPriceX96; // ntETH units per ntUSD unit, X192
  return ((usd * priceX192) >> 192n) * 105n / 100n + 1n;
}

async function ensureAllowance(wallet: ReturnType<typeof walletFor>, token: Address, need: bigint) {
  const me = wallet.account.address;
  const have = await publicClient.readContract({ address: token, abi: tokenAbi, functionName: "allowance", args: [me, d.uniswap.poolSwapTest] });
  if (have >= need) return;
  // A bounded allowance: ten swaps of this size, never unlimited.
  const hash = await wallet.writeContract({ address: token, abi: tokenAbi, functionName: "approve", args: [d.uniswap.poolSwapTest, need * 10n], maxFeePerGas: MAX_GAS_PRICE });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`approve reverted: ${hash}`);
}

function readSwap(r: TransactionReceipt, zeroForOne: boolean): Partial<SwapResult> {
  const [priced] = parseEventLogs({ abi: hookAbi, eventName: "SwapPriced", logs: r.logs.filter((l) => l.address.toLowerCase() === pool.hook.toLowerCase()) });
  const [sw] = parseEventLogs({ abi: managerAbi, eventName: "Swap", logs: r.logs.filter((l) => l.address.toLowerCase() === d.uniswap.poolManager.toLowerCase()) });
  if (!priced || !sw) throw new Error(`no SwapPriced or Swap event in ${r.transactionHash}`);
  const abs = (x: bigint) => (x < 0n ? -x : x);
  // PoolManager's Swap amounts are from the swapper's side: negative = paid in.
  const amountIn = zeroForOne ? abs(sw.args.amount0) : abs(sw.args.amount1);
  const fee = priced.args.fee;
  return {
    tier: Tier[priced.args.tier],
    fee,
    amount0: abs(sw.args.amount0),
    amount1: abs(sw.args.amount1),
    tokenIn: zeroForOne ? "ntUSD" : "ntETH",
    amountIn,
    lpFee: (amountIn * BigInt(fee) + 999_999n) / 1_000_000n,
  };
}

/** Replays the reverted call at the block before it, and names the hook's error inside v4's wrapper. */
async function revertReason(from: Address, args: readonly unknown[], r: TransactionReceipt): Promise<string> {
  try {
    await publicClient.simulateContract({ account: from, address: d.uniswap.poolSwapTest, abi: swapTestAbi, functionName: "swap", args: args as never, blockNumber: r.blockNumber - 1n, gas: 2_000_000n });
    return "the replay at the previous block did not revert";
  } catch (e) {
    return decodeRevert(e);
  }
}

export function decodeRevert(e: unknown): string {
  let data: Hex | undefined;
  for (let c: any = e; c; c = c.cause) if (typeof c.data === "string" && c.data.startsWith("0x")) data = c.data as Hex;
  for (let c: any = e; c && !data; c = c.cause) if (c.raw) data = c.raw as Hex;
  if (!data) return "no revert data";
  try {
    const outer = decodeErrorResult({ abi: managerAbi, data });
    if (outer.errorName === "WrappedError") {
      const [, , reason] = outer.args as readonly [Address, Hex, Hex, Hex];
      const inner = decodeErrorResult({ abi: hookAbi, data: reason });
      return `${inner.errorName}(${(inner.args ?? []).join(",")}) wrapped in WrappedError`;
    }
    return outer.errorName;
  } catch {
    try {
      const inner = decodeErrorResult({ abi: hookAbi, data });
      return `${inner.errorName}(${(inner.args ?? []).join(",")})`;
    } catch {
      return `undecoded ${data.slice(0, 74)}`;
    }
  }
}
