import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Count in a scratch directory, never in the agents' real usage file.
process.env.NAMETAG_STATE_DIR = mkdtempSync(join(tmpdir(), "nametag-caps-"));
const { CAPS, checkCaps, recordUse } = await import("../src/caps.ts");

test("a swap over the per-swap cap is refused", () => {
  assert.throws(() => checkCaps("steady", CAPS.steady.perSwap + 1n), /per-swap cap/);
  assert.doesNotThrow(() => checkCaps("steady", CAPS.steady.perSwap));
});

test("a zero or negative size is refused", () => {
  assert.throws(() => checkCaps("anon", 0n), /positive/);
  assert.throws(() => checkCaps("anon", -1n), /positive/);
});

test("the daily notional cap counts every swap sent today", () => {
  const per = CAPS.sniper.perSwap; // 1,000 ntUSD (6 decimals)
  const fits = Number(CAPS.sniper.perDay / per); // 50 swaps of the maximum size
  for (let i = 0; i < fits; i++) {
    checkCaps("sniper", per);
    recordUse("sniper", per);
  }
  assert.throws(() => checkCaps("sniper", 1n), /daily notional cap/);
  assert.doesNotThrow(() => checkCaps("steady", 1n), "another agent's counter is separate");
});

test("the daily swap count cap", () => {
  for (let i = 0; i < CAPS.anon.swapsPerDay; i++) recordUse("anon", 1n);
  assert.throws(() => checkCaps("anon", 1n), /daily swap cap/);
});
