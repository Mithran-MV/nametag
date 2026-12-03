import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicClient, custom, encodeAbiParameters } from "viem";
import { sepolia } from "viem/chains";

import { resolveText } from "../src/records.ts";

// A client on a stub transport: no network.
const stub = (handler: (method: string) => unknown) =>
  createPublicClient({ chain: sepolia, transport: custom({ request: async ({ method }) => handler(method) }) });

test("an RPC failure is thrown, never read as an empty record", async () => {
  const client = stub(() => {
    throw new Error("connection reset");
  });
  await assert.rejects(resolveText("sniper.nametag.eth", "agent-context", client));
});

test("a name that does not resolve (the Universal Resolver reverts) reads as empty", async () => {
  const client = stub(() => {
    throw Object.assign(new Error("execution reverted"), { code: 3, data: "0x" });
  });
  assert.equal(await resolveText("nobody.nametag.eth", "agent-context", client), "");
});

test("a record is decoded from the Universal Resolver's answer", async () => {
  const inner = encodeAbiParameters([{ type: "string" }], ["7/7"]);
  const answer = encodeAbiParameters([{ type: "bytes" }, { type: "address" }], [inner, "0xb20788C03A0A07cA4c7dFB831a4ff3602D0bC3a1"]);
  const client = stub((method) => {
    if (method === "eth_call") return answer;
    throw new Error(`unexpected ${method}`);
  });
  assert.equal(await resolveText("steady.nametag.eth", "nametag.score", client), "7/7");
});

test("fees are capped at the ceiling, and nothing is sent when the base fee alone is above it", async () => {
  const { cappedFees, capFees } = await import("../src/env.ts");
  const gwei = 1_000_000_000n;
  assert.deepEqual(cappedFees(gwei, 3n * gwei, 5n * gwei, 2n * gwei), { maxFeePerGas: 2n * gwei, maxPriorityFeePerGas: gwei }, "the tip and the total are cut to the cap");
  assert.throws(() => cappedFees(3n * gwei, 1n, 4n * gwei, 2n * gwei), /above the ceiling/);
  const at = (baseFee: bigint) => ({ client: { request: async () => ({ baseFeePerGas: `0x${baseFee.toString(16)}` as `0x${string}` }) } });
  const quiet = { maxFeePerGas: 448n, maxPriorityFeePerGas: 2n };
  assert.deepEqual(await capFees(quiet, at(100n)), quiet, "a request under the cap is untouched");
  assert.deepEqual(await capFees({ maxFeePerGas: 9n * gwei, maxPriorityFeePerGas: 3n * gwei }, at(gwei / 2n)), { maxFeePerGas: 2n * gwei, maxPriorityFeePerGas: (3n * gwei) / 2n });
  await assert.rejects(capFees({ maxFeePerGas: 9n * gwei }, at(3n * gwei)), /above the ceiling/);
  await assert.rejects(capFees({ gasPrice: 3n * gwei }, at(gwei)), /above the ceiling/);
});
