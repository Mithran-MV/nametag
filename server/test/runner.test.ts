import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Limits } from "../src/limits.ts";
import { demoRules, DRIP, DRIP_BELOW, DRIP_GAS_MAX, dripRule, dripSkip, faucetRules, FAUCET_FLOOR } from "../src/runner.ts";
import { pickDirection, swapSteps } from "../src/swaps.ts";

const ADDR = "0x00000000000000000000000000000000000000aa" as const;

test("demo swaps alternate direction, and fall back to the side the wallet can pay for", () => {
  assert.equal(pickDirection(undefined, true, true), true, "the first sells ntUSD");
  assert.equal(pickDirection(true, true, true), false);
  assert.equal(pickDirection(false, true, true), true);
  assert.equal(pickDirection(true, true, false), true, "no ntETH to buy with: sell again");
  assert.equal(pickDirection(false, false, true), false, "no ntUSD to sell: buy again");
  assert.equal(pickDirection(true, false, false), null, "nothing to swap with");
});

test("demo limits: 6 an hour and 20 a day per IP, 150 a day in all", () => {
  let t = 0;
  const l = new Limits(join(mkdtempSync(join(tmpdir(), "nametag-runner-")), "limits.json"), () => t);
  for (let i = 0; i < 6; i++) l.take(demoRules("1.1.1.1"));
  assert.throws(() => l.take(demoRules("1.1.1.1")), /6 per hour/);
  t += 3_600_001;
  for (let i = 0; i < 6; i++) l.take(demoRules("1.1.1.1"));
  t += 3_600_001;
  for (let i = 0; i < 6; i++) l.take(demoRules("1.1.1.1"));
  t += 3_600_001;
  l.take(demoRules("1.1.1.1"));
  l.take(demoRules("1.1.1.1"));
  assert.throws(() => l.take(demoRules("1.1.1.1")), /20 per day/, "the hourly and daily counts are kept apart");
  const [all] = demoRules("x");
  assert.equal(l.remaining(all), 130);
});

test("faucet limits: one claim a day per address and 3 per IP; drips have their own daily cap", () => {
  const l = new Limits(join(mkdtempSync(join(tmpdir(), "nametag-runner-")), "limits.json"), () => 0);
  l.take(faucetRules("2.2.2.2", ADDR));
  assert.throws(() => l.take(faucetRules("3.3.3.3", ADDR)), /1 per day \(faucet:address\)/);
  l.take(faucetRules("2.2.2.2", "0x00000000000000000000000000000000000000bb"));
  l.take(faucetRules("2.2.2.2", "0x00000000000000000000000000000000000000cc"));
  assert.throws(() => l.take(faucetRules("2.2.2.2", "0x00000000000000000000000000000000000000dd")), /3 per day \(faucet:ip\)/);
  assert.equal(dripRule.max, 30);
});

test("the faucet's money: drips of 0.003 ETH to wallets under 0.002, stopping at a 0.03 ETH floor", () => {
  assert.equal(DRIP, 3n * 10n ** 15n);
  assert.equal(DRIP_BELOW, 2n * 10n ** 15n);
  assert.equal(FAUCET_FLOOR, 3n * 10n ** 16n);
  // At most 30 drips a day: 0.09 Sepolia ETH, under half of the faucet's funding.
  assert.equal(DRIP * BigInt(dripRule.max), 9n * 10n ** 16n);
  // Gas per drip is bounded too: 250,000 gas at the 2 gwei ceiling is 0.0005 Sepolia ETH.
  assert.equal(DRIP_GAS_MAX * 2_000_000_000n, 5n * 10n ** 14n);
});

test("each transaction swap() reports becomes one step, updated by its receipt", () => {
  const seen: { what: string; status: string }[] = [];
  const onTx = swapSteps((s) => seen.push(s));
  const a = `0x${"01".repeat(32)}` as const;
  const b = `0x${"02".repeat(32)}` as const;
  onTx(a, "approve", "sent");
  assert.deepEqual(seen.map((s) => s.status), ["sent"]);
  onTx(a, "approve", "reverted");
  assert.deepEqual(seen.map((s) => s.status), ["reverted"], "a reverted approve shows as reverted, not unknown");
  onTx(b, "swap", "sent");
  onTx(b, "swap", "ok");
  assert.deepEqual(seen.map((s) => [s.what, s.status]), [["approve", "reverted"], ["swap", "ok"]]);
});

test("a gas drip goes only to a plain account under 0.002 ETH, while the faucet stays above its floor and drips are left", () => {
  const eth = (milli: number) => BigInt(milli) * 10n ** 15n; // thousandths of a Sepolia ETH, in wei
  const ok = { isContract: false, have: eth(1), faucetEth: eth(100), dripsLeft: 5 };
  assert.equal(dripSkip(ok), null, "an empty plain account gets one");
  assert.match(dripSkip({ ...ok, isContract: true })!, /contracts/);
  assert.match(dripSkip({ ...ok, have: eth(2) })!, /already holds/, "exactly 0.002 is enough");
  assert.equal(dripSkip({ ...ok, have: eth(2) - 1n }), null, "one wei under 0.002 is not");
  assert.match(dripSkip({ ...ok, faucetEth: eth(33) - 1n })!, /floor/, "a drip may not take the faucet under 0.03");
  assert.equal(dripSkip({ ...ok, faucetEth: eth(33) }), null, "0.033 leaves exactly the floor");
  assert.match(dripSkip({ ...ok, dripsLeft: 0 })!, /used up/);
});
