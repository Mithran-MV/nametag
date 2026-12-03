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
