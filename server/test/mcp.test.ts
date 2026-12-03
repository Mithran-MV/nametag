import assert from "node:assert/strict";
import { test } from "node:test";

import { toolAnswer } from "../src/mcp.ts";

test("an MCP tool's answer is the JSON of the read", async () => {
  assert.deepEqual(await toolAnswer(async () => ({ tier: "ANON", feePips: 10_000 })), { content: [{ type: "text", text: '{"tier":"ANON","feePips":10000}' }] });
});

test("an MCP tool's error never carries an RPC URL, and stays one line", async () => {
  const rpcFailure = new Error("HTTP request failed.\n\nStatus: 429\nURL: https://sepolia.example-rpc.io/v3/0123456789abcdef\nRequest body: {}");
  await assert.rejects(
    toolAnswer(async () => {
      throw rpcFailure;
    }),
    (e: Error) => {
      assert.doesNotMatch(e.message, /example-rpc|0123456789abcdef|https?:/);
      assert.doesNotMatch(e.message, /\n/);
      assert.match(e.message, /HTTP request failed/);
      return true;
    },
  );
});
