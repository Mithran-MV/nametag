import type { IncomingMessage, ServerResponse } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod/v4";

import { redact } from "../../ens/src/env.ts";
import { lookup, quoteFee } from "./reads.ts";

/**
 * The `/mcp` endpoint (SPEC section 3): Streamable HTTP, stateless, two read-only tools. Every
 * fleet agent's `agent-endpoint[mcp]` record points here. Answers come from Sepolia at call time.
 */
const name = z.string().min(3).max(255).describe("an ENS name, such as steady.nametag.eth");
const amount0 = z
  .string()
  .regex(/^[0-9]{1,15}$/)
  .describe("trade size in ntUSD base units (6 decimals): 100000000 is 100 ntUSD");

/**
 * One tool call's answer: the read as JSON. A failure is rethrown with every URL removed and on one line, because
 * the SDK sends the message to the caller and viem's RPC errors name the RPC URL, which may hold a key.
 */
export async function toolAnswer(read: () => Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await read()) }] };
  } catch (e) {
    throw new Error(redact(e instanceof Error ? e.message : e).replace(/\s+/g, " ").trim().slice(0, 300));
  }
}

function build(): McpServer {
  const server = new McpServer({ name: "nametag", version: "0.4.0" });
  server.registerTool(
    "get_agent",
    {
      description:
        "An ENS name's agent records (addr, nametag.score, agent-context, agent-endpoint[mcp], payment-preference, and its ENSIP-25 link to the ERC-8004 entry), its standing in the Nametag Uniswap v4 hook on Sepolia (enrolled, blocked, score, graded trades, TRUSTED allowance) and the fee it would pay now for 100 ntUSD.",
      inputSchema: { name },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => toolAnswer(() => lookup(args.name)),
  );
  server.registerTool(
    "quote_fee",
    {
      description:
        "The LP fee the Nametag hook would charge this ENS name now for a swap of amount0 ntUSD, read with the hook's quote(). feePips is in hundredths of a bip: 10000 is 1.00%. BLOCKED means the swap would revert.",
      inputSchema: { name, amount0 },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => toolAnswer(() => quoteFee(args.name, BigInt(args.amount0))),
  );
  return server;
}

/** Handles one POST to /mcp with a fresh server and transport, as the SDK's stateless example does. */
export async function handleMcp(req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
  const server = build();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
