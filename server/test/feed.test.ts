import assert from "node:assert/strict";
import { test } from "node:test";

import { buildRows, positionFees, type HookEvent, type PoolSwap } from "../src/feed.ts";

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
