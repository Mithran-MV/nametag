import type { Address, Hex } from "viem";

/**
 * The feed's rows, built from decoded chain events. Pure: the indexer (reads.ts) fetches and decodes
 * the logs, and this file joins them. Amounts are strings of base units (ntUSD 6 decimals, ntETH 18).
 */
export const TIERS = ["ANON", "PROBATION", "VERIFIED", "TRUSTED"] as const;

export type HookEvent =
  | { kind: "SwapPriced"; block: bigint; tx: Hex; logIndex: number; node: Hex; tier: number; fee: number; amount0: bigint }
  | { kind: "Graded"; block: bigint; tx: Hex; logIndex: number; node: Hex; toxic: boolean; score: number; graded: number; allowance: bigint }
  | { kind: "AgentBlocked"; block: bigint; tx: Hex; logIndex: number; node: Hex }
  | { kind: "Enrolled"; block: bigint; tx: Hex; logIndex: number; node: Hex; account: Address; agentId: bigint }
  | { kind: "Unenrolled"; block: bigint; tx: Hex; logIndex: number; node: Hex };

/** PoolManager's Swap for our pool. Amounts are the swapper's side: negative = paid in. */
export type PoolSwap = { block: bigint; tx: Hex; logIndex: number; amount0: bigint; amount1: bigint };

export type Row =
  | {
      kind: "swap";
      block: string;
      tx: Hex;
      logIndex: number;
      node: Hex | null; // null: no identity named
      tier: (typeof TIERS)[number];
      feePips: number; // hundredths of a bip: 10,000 = 1.00%
      tokenIn: "ntUSD" | "ntETH";
      amountIn: string;
      amountOut: string;
      lpFee: string; // base units of tokenIn: amountIn x fee / 1e6, rounded up
    }
  | { kind: "graded"; block: string; tx: Hex; logIndex: number; node: Hex; toxic: boolean; score: number; graded: number; allowance: string }
  | { kind: "blocked"; block: string; tx: Hex; logIndex: number; node: Hex }
  | { kind: "enrolled"; block: string; tx: Hex; logIndex: number; node: Hex; account: Address; agentId: string }
  | { kind: "unenrolled"; block: string; tx: Hex; logIndex: number; node: Hex };

const ZERO = `0x${"0".repeat(64)}` as Hex;
const abs = (x: bigint) => (x < 0n ? -x : x);

/**
 * Joins each SwapPriced with the pool's Swap in the same transaction: the hook's afterSwap emits
 * SwapPriced right after the PoolManager's Swap, so in a transaction with several swaps the n-th of each
 * belong together. Rows come newest first.
 */
export function buildRows(hook: HookEvent[], swaps: PoolSwap[]): Row[] {
  const byTx = new Map<Hex, PoolSwap[]>();
  for (const s of [...swaps].sort((a, b) => a.logIndex - b.logIndex)) byTx.set(s.tx, [...(byTx.get(s.tx) ?? []), s]);
  const used = new Map<Hex, number>();
  const rows: Row[] = [];
  for (const e of [...hook].sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1))) {
    const base = { block: e.block.toString(), tx: e.tx, logIndex: e.logIndex };
    if (e.kind === "SwapPriced") {
      const i = used.get(e.tx) ?? 0;
      const s = byTx.get(e.tx)?.[i];
      used.set(e.tx, i + 1);
      if (!s) continue; // the pool's Swap is not indexed yet; it will be on the next pass
      const zeroForOne = s.amount0 < 0n;
      const amountIn = zeroForOne ? abs(s.amount0) : abs(s.amount1);
      const amountOut = zeroForOne ? abs(s.amount1) : abs(s.amount0);
      rows.push({
        kind: "swap",
        ...base,
        node: e.node === ZERO ? null : e.node,
        tier: TIERS[e.tier] ?? "ANON",
        feePips: e.fee,
        tokenIn: zeroForOne ? "ntUSD" : "ntETH",
        amountIn: amountIn.toString(),
        amountOut: amountOut.toString(),
        lpFee: ((amountIn * BigInt(e.fee) + 999_999n) / 1_000_000n).toString(),
      });
    } else if (e.kind === "Graded") {
      rows.push({ kind: "graded", ...base, node: e.node, toxic: e.toxic, score: e.score, graded: e.graded, allowance: e.allowance.toString() });
    } else if (e.kind === "AgentBlocked") {
      rows.push({ kind: "blocked", ...base, node: e.node });
    } else if (e.kind === "Enrolled") {
      rows.push({ kind: "enrolled", ...base, node: e.node, account: e.account, agentId: e.agentId.toString() });
    } else {
      rows.push({ kind: "unenrolled", ...base, node: e.node });
    }
  }
  return rows.reverse();
}

/** Fees earned by a full-range position minted when fee growth was zero: growth x liquidity / 2^128. */
export function positionFees(feeGrowthGlobal: bigint, liquidity: bigint): bigint {
  return (feeGrowthGlobal * liquidity) >> 128n;
}

/** Rows the feed keeps however old they are: there are few of them, and the page and the town need each one. */
const KEPT = new Set<Row["kind"]>(["blocked", "enrolled", "unenrolled"]);
/** At most this many older rows: anyone can enroll, so the kept rows need a ceiling. Blocks go in first. */
export const KEPT_MAX = 100;

/**
 * What a page gets: the newest `limit` rows, then the older rows it still needs, all newest first. Those are every
 * block, enrol and unenrol, each name's latest grade, and each name's latest swap at each tier, up to `max` of them,
 * blocks first. A busy pool would otherwise push a blocked agent's block, or the last swap of a name that has
 * stopped trading, out of the feed.
 */
export function feedWindow<R extends Row>(rows: R[], limit: number, max = KEPT_MAX): R[] {
  const out = rows.slice(0, limit);
  const keyOf = (r: Row) => (r.kind === "swap" ? `swap:${r.node ?? "-"}:${r.tier}` : r.kind === "graded" ? `graded:${r.node}` : null);
  const have = new Set(out.map(keyOf));
  const older: R[] = [];
  for (const r of rows.slice(limit)) {
    const key = keyOf(r);
    if (key === null ? !KEPT.has(r.kind) : have.has(key)) continue;
    have.add(key);
    older.push(r);
  }
  if (older.length <= max) return out.concat(older);
  const blocks = older.filter((r) => r.kind === "blocked").slice(0, max);
  const keep = new Set([...blocks, ...older.filter((r) => r.kind !== "blocked").slice(0, max - blocks.length)]);
  return out.concat(older.filter((r) => keep.has(r)));
}
