import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

import { redact } from "../../ens/src/env.ts";
import { d, pool } from "../../agents/src/pool.ts";
import { feedWindow } from "./feed.ts";
import { clientIp, HttpError, ReadLimiter, readJson, requestUrl, sendJson, serveStatic } from "./http.ts";
import { handleMcp } from "./mcp.ts";
import { attachPresence } from "./presence.ts";
import { fixedFacts, Indexer, InputError, lookup, poolStats, quoteFee, refusalCheck } from "./reads.ts";

/**
 * The live page's server (ADR-0005): read routes, `/mcp`, the game's presence socket at `/ws`, and the built
 * page. It holds no key in this file; the demo-swap runner and faucet attach their own routes.
 */
export type Route = (req: IncomingMessage, res: ServerResponse, url: URL, ip: string) => Promise<boolean>;

const WEB = fileURLToPath(new URL("../../web/dist", import.meta.url));
const POLL_MS = 12_000;

function cached<T>(ms: number, load: () => Promise<T>): () => Promise<T> {
  let at = 0;
  let value: Promise<T> | undefined;
  return () => {
    if (!value || Date.now() - at > ms) {
      at = Date.now();
      value = load().catch((e) => {
        value = undefined;
        throw e;
      });
    }
    return value;
  };
}

function amountParam(url: URL): bigint {
  const raw = url.searchParams.get("amount0") ?? "100000000";
  if (!/^[0-9]{1,15}$/.test(raw)) throw new HttpError(400, "amount0 is ntUSD base units (6 decimals), at most 15 digits");
  return BigInt(raw);
}

export function startApp(opts: { host: string; port: number; routes?: Route[] }): { server: Server; indexer: Indexer } {
  const indexer = new Indexer();
  const state = { indexedAt: 0, error: null as string | null };
  let polling = false;
  const poll = async () => {
    if (polling) return;
    polling = true;
    try {
      await indexer.poll();
      state.indexedAt = Date.now();
      state.error = null;
    } catch (e) {
      state.error = redact(e);
    } finally {
      polling = false;
    }
  };
  void poll();
  setInterval(() => void poll(), POLL_MS).unref();

  const stats = cached(15_000, poolStats);
  const refusal = cached(60_000, () => refusalCheck());
  const fixed = cached(3_600_000, fixedFacts);
  const reads = new ReadLimiter(120, 60_000);
  const mcpLimit = new ReadLimiter(60, 60_000);

  const fleet = Object.entries(d.nametag?.agents ?? {}).map(([label, a]) => ({ label, name: a.name, account: a.account, agentId: a.agentId }));

  const server = createServer(async (req, res) => {
    const url = requestUrl(req);
    if (!url) return sendJson(res, 400, { error: "bad request URL" });
    const ip = clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]);
    try {
      for (const route of opts.routes ?? []) if (await route(req, res, url, ip)) return;
      if (url.pathname === "/mcp") {
        if (req.method !== "POST") {
          res.writeHead(405, { allow: "POST", "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: this endpoint is stateless, POST only" }, id: null }));
          return;
        }
        mcpLimit.check(ip);
        await handleMcp(req, res, await readJson(req));
        return;
      }
      if (url.pathname.startsWith("/api/")) {
        if (req.method !== "GET") throw new HttpError(405, "GET only");
        reads.check(ip);
        switch (url.pathname) {
          case "/api/status":
            return sendJson(res, 200, {
              chainId: d.chainId,
              explorer: "https://sepolia.etherscan.io",
              head: indexer.head,
              indexedAt: state.indexedAt || null,
              indexError: state.error,
              contracts: {
                hook: pool.hook,
                poolId: pool.poolId,
                ntUSD: pool.ntUSD,
                ntETH: pool.ntETH,
                poolManager: d.uniswap.poolManager,
                poolSwapTest: d.uniswap.poolSwapTest,
                identityRegistry: d.erc8004.identityRegistry,
              },
              poolKey: { currency0: pool.currency0, currency1: pool.currency1, fee: pool.fee, tickSpacing: pool.tickSpacing, hooks: pool.hook },
              parent: d.nametag?.parent?.name,
              fleet,
              pool: await stats(),
              ...(await fixed()),
            });
          case "/api/feed": {
            const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 60) || 60));
            const counts = { swaps: 0, blocked: 0, graded: 0 };
            for (const r of indexer.rows) if (r.kind === "swap") counts.swaps++; else if (r.kind === "blocked") counts.blocked++; else if (r.kind === "graded") counts.graded++;
            return sendJson(res, 200, { ready: state.indexedAt > 0, head: indexer.head, counts, recent: Math.min(limit, indexer.rows.length), rows: feedWindow(indexer.rows, limit) });
          }
          case "/api/agent":
            return sendJson(res, 200, await lookup(url.searchParams.get("name") ?? "", amountParam(url)));
          case "/api/quote":
            return sendJson(res, 200, await quoteFee(url.searchParams.get("name") ?? "", amountParam(url)));
          case "/api/refusal":
            return sendJson(res, 200, await refusal());
          default:
            throw new HttpError(404, "no such route");
        }
      }
      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "GET only");
      serveStatic(WEB, url.pathname, res);
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
      if (e instanceof InputError) return sendJson(res, 400, { error: e.message });
      console.error(`${req.method} ${url.pathname}: ${redact(e)}`);
      sendJson(res, 502, { error: "the chain read failed; try again shortly" });
    }
  });
  // Other visitors in the town, at /ws (ADR-0009).
  attachPresence(server);
  server.listen(opts.port, opts.host);
  return { server, indexer };
}
