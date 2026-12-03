import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";

import { agentKey } from "../src/keys.ts";

// A well-known public test key (Foundry's first default account), never used on a live network here.
const ROOT = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

test("agent keys are deterministic, distinct per label and distinct from the root", () => {
  const a = agentKey(ROOT, "steady");
  assert.equal(a, agentKey(ROOT, "steady"));
  assert.notEqual(a, agentKey(ROOT, "sniper"));
  assert.notEqual(a, ROOT);
  assert.notEqual(privateKeyToAccount(a).address, privateKeyToAccount(ROOT).address);
});

test("labels are restricted to ENS-safe characters", () => {
  assert.throws(() => agentKey(ROOT, "Steady"));
  assert.throws(() => agentKey(ROOT, "a.b"));
});
