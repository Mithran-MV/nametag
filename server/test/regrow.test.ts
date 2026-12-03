import assert from "node:assert/strict";
import { test } from "node:test";

import { nextMove } from "../src/regrow.ts";
import { couldReachFloor } from "../src/swaps.ts";

const base = { otherBlocked: false, sourceBlocked: false, enrolled: false, blocked: false, sinceTradeMs: 0, gasOk: true, nearFloor: false };

test("the clone enrolls only after a fleet agent is blocked", () => {
  assert.equal(nextMove(base), "wait");
  assert.equal(nextMove({ ...base, otherBlocked: true }), "enroll");
});

test("the clone never re-spawns a blocked strategy: if steady, whose strategy it copies, is blocked, it stays out", () => {
  assert.equal(nextMove({ ...base, sourceBlocked: true }), "wait");
  assert.equal(nextMove({ ...base, otherBlocked: true, sourceBlocked: true }), "wait");
});

test("once enrolled, the clone trades every 30 minutes, not faster", () => {
  assert.equal(nextMove({ ...base, otherBlocked: true, enrolled: true, sinceTradeMs: 29 * 60_000 }), "wait");
  assert.equal(nextMove({ ...base, otherBlocked: true, enrolled: true, sinceTradeMs: 30 * 60_000 }), "trade");
});

test("the clone does not trade while one more trade could get it blocked", () => {
  assert.equal(nextMove({ ...base, otherBlocked: true, enrolled: true, sinceTradeMs: 1e9, nearFloor: true }), "wait");
});

test("a blocked clone, or one below its gas floor, does nothing", () => {
  assert.equal(nextMove({ ...base, otherBlocked: true, blocked: true }), "wait");
  assert.equal(nextMove({ ...base, otherBlocked: true, enrolled: true, sinceTradeMs: 1e9, gasOk: false }), "wait");
  assert.equal(nextMove({ ...base, otherBlocked: true, gasOk: false }), "wait");
});

test("one more trade could reach the block floor if it and every trade still waiting graded toxic (live params: PENALTY 3, FLOOR -6)", () => {
  const p = { PENALTY: 3, FLOOR: -6 };
  const trade = 100_000_000n; // 100 ntUSD, 6 decimals
  assert.equal(couldReachFloor({ score: 7, pending0: 0n }, trade, p), false, "7 - 3 = 4");
  assert.equal(couldReachFloor({ score: 7, pending0: 299_500_000n }, trade, p), false, "about 3 waiting: 7 - 12 = -5");
  assert.equal(couldReachFloor({ score: 7, pending0: 400_000_000n }, trade, p), true, "4 waiting: 7 - 15 = -8");
  assert.equal(couldReachFloor({ score: 0, pending0: 99_950_000n }, trade, p), true, "a sell's output is a little under 100: 0 - 6 = -6, at the floor");
  assert.equal(couldReachFloor({ score: -2, pending0: 0n }, trade, p), false, "-2 - 3 = -5");
  assert.equal(couldReachFloor({ score: -3, pending0: 0n }, trade, p), true, "-3 - 3 = -6");
});
