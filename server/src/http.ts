import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";

/** Small HTTP helpers for the Nametag server. No framework: node:http only. */

const LOCAL = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

let warned = false;

/**
 * The visitor's IP. Behind the local reverse proxy, the right-most X-Forwarded-For entry is the address
 * the proxy saw; entries to its left are whatever the client sent and are not trusted. A request that does
 * not come from the proxy is keyed by its own socket address. An IPv6 address is keyed by its /64, since
 * one visitor usually holds the whole /64.
 */
export function clientIp(remote: string | undefined, forwarded: string | string[] | undefined): string {
  const socket = remote ?? "unknown";
  if (LOCAL.has(socket) && forwarded === undefined && !warned && process.env.NODE_ENV === "production") {
    warned = true; // every visitor would share one limit bucket: the proxy must send X-Forwarded-For
    console.error("warning: a request through the proxy had no X-Forwarded-For; per-IP limits are shared");
  }
  if (!LOCAL.has(socket) || forwarded === undefined) return limitKey(socket);
  const header = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
  const last = header.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
  return limitKey(last ?? socket);
}

/** IPv4 as is; IPv6 cut to its first four groups (its /64); an IPv4-mapped IPv6 address as IPv4. */
export function limitKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "") || "0").join(":")}::/64`;
}

/** The request's URL, or null when it does not parse (`//:99999` throws in `new URL`): the caller answers 400. */
export function requestUrl(req: IncomingMessage): URL | null {
  try {
    return new URL(req.url ?? "/", "http://localhost");
  } catch {
    return null;
  }
}

/** POST bodies must be JSON: a cross-site form cannot send that content type without a preflight. */
export function requireJson(req: IncomingMessage): void {
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new HttpError(415, "send the body as application/json");
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown, maxAgeSeconds = 0): void {
  const text = JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": maxAgeSeconds > 0 ? `public, max-age=${maxAgeSeconds}` : "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(text);
}

/** Reads a JSON body of at most `limit` bytes. */
export async function readJson(req: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, "request body too large");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "the body is not JSON");
  }
}

/** In-memory sliding window for read endpoints, per key. Spending endpoints use the persisted Limits. */
export class ReadLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  check(key: string): void {
    const since = this.now() - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (recent.length >= this.max) throw new HttpError(429, `too many requests: ${this.max} per ${this.windowMs / 1000} seconds`);
    recent.push(this.now());
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.every((t) => t <= since)) this.hits.delete(k);
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Serves the built page from `root`. Paths that do not name a file fall back to index.html, so the page's
 * own routes work on reload. Nothing outside `root` is served.
 */
export function serveStatic(root: string, pathname: string, res: ServerResponse): void {
  const base = resolve(root);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, "bad path");
  }
  let file = resolve(join(base, decoded));
  if (file !== base && !file.startsWith(base + sep)) throw new HttpError(404, "not found");
  if (!existsSync(file) || !statSync(file).isFile()) {
    // A missing asset is a 404; anything else (such as /agent/steady.nametag.eth) is one of the page's routes.
    if (TYPES[extname(decoded)] || decoded.startsWith("/assets/")) throw new HttpError(404, "not found");
    file = join(base, "index.html");
    if (!existsSync(file)) throw new HttpError(404, "the page is not built: run npm run web:build");
  }
  const immutable = file.startsWith(join(base, "assets") + sep);
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(readFileSync(file));
}
