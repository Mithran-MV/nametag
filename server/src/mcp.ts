import type { IncomingMessage, ServerResponse } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod/v4";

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

function build(): McpServer {
  const server = new McpServer({ name: "nametag", version: "0.4.0" });
  server.registerTool(
    "get_agent",
    {
      description:
        "An ENS name's agent records (addr, nametag.score, agent-context), its standing in the Nametag Uniswap v4 hook on Sepolia (enrolled, blocked, score, graded trades, TRUSTED allowance) and the fee it would pay now for 100 ntUSD.",
      inputSchema: { name },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => ({ content: [{ type: "text", text: JSON.stringify(await lookup(args.name)) }] }),
  );
  server.registerTool(
    "quote_fee",
    {
      description:
        "The LP fee the Nametag hook would charge this ENS name now for a swap of amount0 ntUSD, read with the hook's quote(). feePips is in hundredths of a bip: 10000 is 1.00%. BLOCKED means the swap would revert.",
      inputSchema: { name, amount0 },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => ({ content: [{ type: "text", text: JSON.stringify(await quoteFee(args.name, BigInt(args.amount0))) }] }),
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
