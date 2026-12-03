import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeErrorResult, toFunctionSelector } from "viem";

import { decodeRevert, hookAbi, managerAbi, usdPerEth } from "../src/pool.ts";

const node = "0x790ec797d532b5801167afbbf0d1e7cd5ca9da4a0d53bc88f2880e875fc7fa54"; // namehash("steady.nametag.eth")

test("names the hook's AgentBlocked inside v4's WrappedError", () => {
  const reason = encodeErrorResult({ abi: hookAbi, errorName: "AgentBlocked", args: [node] });
  const details = encodeErrorResult({ abi: managerAbi, errorName: "HookCallFailed" });
  const data = encodeErrorResult({
    abi: managerAbi,
    errorName: "WrappedError",
    args: ["0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0", toFunctionSelector("beforeSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),bytes)"), reason, details],
  });
  // The shape viem gives a reverted call: the raw data on a nested cause.
  const err = { message: "reverted", cause: { message: "inner", raw: data } };
  assert.equal(decodeRevert(err), `AgentBlocked(${node}) wrapped in WrappedError`);
});

test("a hook error outside the wrapper is named too", () => {
  const data = encodeErrorResult({ abi: hookAbi, errorName: "NotTheAccount" });
  assert.equal(decodeRevert({ cause: { data } }), "NotTheAccount()");
});

test("no data is reported, not guessed", () => {
  assert.equal(decodeRevert(new Error("timeout")), "no revert data");
});

test("the deployed start price reads as 2,000 ntUSD per ntETH", () => {
  // sqrtPriceX96 written by script/Deploy.s.sol for 1 ntETH = 2,000 ntUSD, ntUSD as token0.
  assert.ok(Math.abs(usdPerEth(1771595571142957102961017161607260n) - 2000) < 1e-6);
});

test("the gas margin covers the first-touch cases that ran out of gas on Sepolia", async () => {
  const { withMargin } = await import("../src/pool.ts");
  // 2026-12-04: a checkpoint estimated at 48,198 gas used 176,008 as the block's first touch, and a
  // steady swap sent with its bare estimate (479,847) ran out where the same swap used about 775k.
  assert.ok(withMargin(48_198n) >= 176_008n);
  assert.ok(withMargin(479_847n) >= 801_477n);
});

test("the price limit is a move against the swapper, inside v4's bounds", async () => {
  const { priceLimit } = await import("../src/pool.ts");
  const p = 1771595571142957102961017161607260n; // the deployed start price
  const down = priceLimit(p, true, 200); // selling token0 lowers the price
  const up = priceLimit(p, false, 200);
  assert.ok(down < p && up > p);
  // A 2% price move is about a 1% sqrt-price move.
  assert.ok(Math.abs(Number(down) / Number(p) - Math.sqrt(0.98)) < 1e-6);
  assert.equal(priceLimit(4295128741n, true, 500), 4295128740n, "clamped to MIN_SQRT_PRICE + 1");
});
