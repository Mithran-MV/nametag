import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Limits, LimitError } from "../src/limits.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function fresh(now: () => number) {
  return new Limits(join(mkdtempSync(join(tmpdir(), "nametag-limits-")), "limits.json"), now);
}

test("each rule counts within its window and refuses past its limit", () => {
  let t = 0;
  const l = fresh(() => t);
  const rules = [{ bucket: "demo:ip", key: "1.2.3.4", max: 2, windowMs: HOUR }];
  l.take(rules);
  l.take(rules);
  assert.throws(() => l.take(rules), (e) => e instanceof LimitError && /2 per hour/.test(e.message));
  t += HOUR + 1;
  assert.doesNotThrow(() => l.take(rules), "the window has passed");
});

test("a refused request counts against no rule", () => {
  const l = fresh(() => 0);
  const global = { bucket: "demo:all", key: "all", max: 5, windowMs: DAY };
  const ip = { bucket: "demo:ip", key: "9.9.9.9", max: 1, windowMs: DAY };
  l.take([global, ip]);
  assert.throws(() => l.take([global, ip]));
  assert.equal(l.remaining(global), 4, "the second request was refused by the IP rule, so the global count did not move");
});

test("counts survive a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "nametag-limits-"));
  const rule = { bucket: "faucet:address", key: "0xabc", max: 1, windowMs: DAY };
  new Limits(join(dir, "limits.json"), () => 10).take([rule]);
  assert.throws(() => new Limits(join(dir, "limits.json"), () => 20).take([rule]), LimitError);
});

test("keys are kept apart", () => {
  const l = fresh(() => 0);
  l.take([{ bucket: "faucet:ip", key: "a", max: 1, windowMs: DAY }]);
  assert.doesNotThrow(() => l.take([{ bucket: "faucet:ip", key: "b", max: 1, windowMs: DAY }]));
});
