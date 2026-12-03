import assert from "node:assert/strict";
import { test } from "node:test";

import { nextMove } from "../src/regrow.ts";

const base = { anyBlocked: false, enrolled: false, blocked: false, sinceTradeMs: 0, gasOk: true };

test("the clone enrolls only after a fleet agent is blocked", () => {
  assert.equal(nextMove(base), "wait");
  assert.equal(nextMove({ ...base, anyBlocked: true }), "enroll");
});

test("once enrolled, the clone trades every 30 minutes, not faster", () => {
  assert.equal(nextMove({ ...base, anyBlocked: true, enrolled: true, sinceTradeMs: 29 * 60_000 }), "wait");
  assert.equal(nextMove({ ...base, anyBlocked: true, enrolled: true, sinceTradeMs: 30 * 60_000 }), "trade");
});

test("a blocked clone, or one below its gas floor, does nothing", () => {
  assert.equal(nextMove({ ...base, anyBlocked: true, blocked: true }), "wait");
  assert.equal(nextMove({ ...base, anyBlocked: true, enrolled: true, sinceTradeMs: 1e9, gasOk: false }), "wait");
  assert.equal(nextMove({ ...base, anyBlocked: true, gasOk: false }), "wait");
});
