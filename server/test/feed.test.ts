import assert from "node:assert/strict";
import { test } from "node:test";

import { buildRows, feedWindow, positionFees, type HookEvent, type PoolSwap, type Row } from "../src/feed.ts";

const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;
const node = `0x${"11".repeat(32)}` as `0x${string}`;
const ZERO = `0x${"0".repeat(64)}` as `0x${string}`;

test("a swap row joins the hook's price with the pool's amounts, and its LP fee rounds up", () => {
  // The recorded ANON swap: 150 ntUSD in at 1.00% paid 1.5 ntUSD to LPs (docs/PROOF.md).
  const priced: Extract<HookEvent, { kind: "SwapPriced" }> = { kind: "SwapPriced", block: 12265164n, tx: tx(1), logIndex: 5, node: ZERO, tier: 0, fee: 10_000, amount0: 150_000_000n };
  const hook: HookEvent[] = [priced];
  const swaps: PoolSwap[] = [{ block: 12265164n, tx: tx(1), logIndex: 4, amount0: -150_000_000n, amount1: 74_000_000_000_000_000n }];
  const [row] = buildRows(hook, swaps);
  assert.equal(row.kind, "swap");
  if (row.kind !== "swap") return;
  assert.equal(row.node, null, "no identity named");
  assert.equal(row.tier, "ANON");
  assert.equal(row.tokenIn, "ntUSD");
  assert.equal(row.amountIn, "150000000");
  assert.equal(row.lpFee, "1500000");
  const [tiny] = buildRows([{ ...priced, fee: 3_000 }], [{ ...swaps[0], amount0: -1n }]);
  assert.equal(tiny.kind === "swap" && tiny.lpFee, "1", "a fraction of a base unit rounds up");
});

test("a buy of ntUSD pays in ntETH, and two swaps in one transaction pair in order", () => {
  const hook: HookEvent[] = [
    { kind: "SwapPriced", block: 1n, tx: tx(2), logIndex: 3, node, tier: 3, fee: 500, amount0: 10n },
    { kind: "SwapPriced", block: 1n, tx: tx(2), logIndex: 7, node, tier: 1, fee: 3_000, amount0: 20n },
  ];
  const swaps: PoolSwap[] = [
    { block: 1n, tx: tx(2), logIndex: 6, amount0: -20n, amount1: 9n },
    { block: 1n, tx: tx(2), logIndex: 2, amount0: 10n, amount1: -4_000_000n },
  ];
  const rows = buildRows(hook, swaps);
  assert.deepEqual(rows.map((r) => r.kind === "swap" && [r.tier, r.tokenIn, r.amountIn]), [
    ["PROBATION", "ntUSD", "20"],
    ["TRUSTED", "ntETH", "4000000"],
  ]);
});

test("grades, blocks and enrolments come through newest first; a swap with no pool event yet waits", () => {
  const rows = buildRows(
    [
      { kind: "Enrolled", block: 5n, tx: tx(3), logIndex: 0, node, account: "0x0000000000000000000000000000000000000001", agentId: 7n },
      { kind: "Graded", block: 9n, tx: tx(4), logIndex: 0, node, toxic: true, score: -6, graded: 2, allowance: 0n },
      { kind: "AgentBlocked", block: 9n, tx: tx(4), logIndex: 1, node },
      { kind: "SwapPriced", block: 10n, tx: tx(5), logIndex: 1, node, tier: 1, fee: 3_000, amount0: 1n },
    ],
    [],
  );
  assert.deepEqual(rows.map((r) => r.kind), ["blocked", "graded", "enrolled"]);
});

test("a full-range position's fees are fee growth times its liquidity over 2^128", () => {
  assert.equal(positionFees(3n << 128n, 7n), 21n);
  assert.equal(positionFees((1n << 128n) / 2n, 3n), 1n, "rounds down, as v4 does");
});

test("the feed window keeps old blocks, enrols, each name's latest grade and its latest swap per tier", () => {
  const a = `0x${"aa".repeat(32)}` as `0x${string}`;
  const b = `0x${"bb".repeat(32)}` as `0x${string}`;
  const row = (kind: string, n: number, extra: Record<string, unknown> = {}) => ({ kind, block: String(n), tx: tx(n), logIndex: 0, ...extra }) as unknown as Row;
  const swap = (n: number, who: `0x${string}` | null, tier: string) => row("swap", n, { node: who, tier });
  // Newest first, as buildRows gives them: name a trades often, and b traded, was graded and was blocked long ago.
  const rows: Row[] = [
    swap(20, a, "TRUSTED"),
    swap(19, a, "TRUSTED"),
    row("graded", 18, { node: a }),
    swap(17, a, "TRUSTED"),
    swap(9, a, "PROBATION"),
    row("blocked", 8, { node: b }),
    row("graded", 7, { node: b }),
    row("graded", 6, { node: b }),
    swap(5, b, "VERIFIED"),
    swap(4, b, "VERIFIED"),
    swap(3, null, "ANON"),
    row("enrolled", 2, { node: b }),
    row("unenrolled", 1, { node: a }),
  ];
  const shown = feedWindow(rows, 3);
  assert.deepEqual(
    shown.map((r) => `${r.kind}@${r.block}`),
    ["swap@20", "swap@19", "graded@18", "swap@9", "blocked@8", "graded@7", "swap@5", "swap@3", "enrolled@2", "unenrolled@1"],
    "the newest three, then what a page still needs, still newest first",
  );
  assert.deepEqual(feedWindow(rows, 50), rows, "a window as long as the feed is the whole feed");
  assert.deepEqual(feedWindow([], 3), []);
});

test("the kept older rows have a ceiling, and a block stays inside it", () => {
  const row = (kind: string, n: number) => ({ kind, block: String(n), tx: tx(n), logIndex: 0, node: tx(1000 + n) }) as unknown as Row;
  // Two recent rows, then 30 old enrolments with the one block oldest of all.
  const rows: Row[] = [row("enrolled", 100), row("enrolled", 99), ...Array.from({ length: 30 }, (_, i) => row("enrolled", 50 - i)), row("blocked", 1)];
  const shown = feedWindow(rows, 2, 10);
  assert.equal(shown.length, 12, "the window and at most 10 older rows");
  assert.deepEqual(shown.slice(0, 2), rows.slice(0, 2));
  assert.equal(shown.at(-1)?.kind, "blocked", "the block is kept, and stays last: oldest");
  assert.deepEqual(shown.slice(2, 11).map((r) => r.block), ["50", "49", "48", "47", "46", "45", "44", "43", "42"], "then the newest of the rest");
});
