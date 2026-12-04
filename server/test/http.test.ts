import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { clientIp, HttpError, ReadLimiter, requestUrl, serveStatic } from "../src/http.ts";

test("behind the local proxy the visitor is the right-most forwarded address; a spoofed left entry is ignored", () => {
  assert.equal(clientIp("127.0.0.1", "6.6.6.6, 203.0.113.9"), "203.0.113.9");
  assert.equal(clientIp("::1", "203.0.113.9"), "203.0.113.9");
});

test("a request that does not come through the proxy is keyed by its socket, whatever it claims", () => {
  assert.equal(clientIp("198.51.100.4", "1.1.1.1"), "198.51.100.4");
  assert.equal(clientIp("127.0.0.1", undefined), "127.0.0.1");
});

test("the read limiter refuses past its limit per key and frees up after the window", () => {
  let t = 0;
  const l = new ReadLimiter(2, 1_000, () => t);
  l.check("a");
  l.check("a");
  assert.throws(() => l.check("a"), (e) => e instanceof HttpError && e.status === 429);
  assert.doesNotThrow(() => l.check("b"));
  t = 1_001;
  assert.doesNotThrow(() => l.check("a"));
});

function capture() {
  const out = { status: 0, body: "" };
  const res = {
    writeHead(status: number) {
      out.status = status;
      return this;
    },
    end(b?: Buffer | string) {
      out.body = b === undefined ? "" : b.toString();
    },
  } as unknown as ServerResponse;
  return { out, res };
}

test("static files: the page's routes fall back to index.html, and nothing outside the root is served", () => {
  const root = mkdtempSync(join(tmpdir(), "nametag-web-"));
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "index.html"), "<html>page</html>");
  writeFileSync(join(root, "assets", "a.js"), "js");
  writeFileSync(join(root, "..", "secret.txt"), "no");
  const page = capture();
  serveStatic(root, "/agent/steady.nametag.eth", page.res);
  assert.equal(page.out.body, "<html>page</html>");
  const asset = capture();
  serveStatic(root, "/assets/a.js", asset.res);
  assert.equal(asset.out.body, "js");
  assert.throws(() => serveStatic(root, "/../secret.txt", capture().res), (e) => e instanceof HttpError && e.status === 404);
  assert.throws(() => serveStatic(root, "/%2e%2e/secret.txt", capture().res), (e) => e instanceof HttpError && e.status === 404);
  assert.throws(() => serveStatic(root, "/missing.js", capture().res), (e) => e instanceof HttpError && e.status === 404);
});

test("a bad name is the visitor's input: a short message, no stack", async () => {
  const { parseName, InputError } = await import("../src/reads.ts");
  assert.equal(parseName(" Steady.Nametag.ETH "), "steady.nametag.eth");
  for (const bad of ["NOTAname", "ab\u0000.eth", "", "x".repeat(256)]) {
    assert.throws(() => parseName(bad), (e) => e instanceof InputError && !e.message.includes("\n") && e.message.length < 200);
  }
});

test("IPv6 visitors are keyed by their /64; IPv4 and mapped IPv4 as the address", async () => {
  const { limitKey } = await import("../src/http.ts");
  assert.equal(limitKey("203.0.113.9"), "203.0.113.9");
  assert.equal(limitKey("::ffff:203.0.113.9"), "203.0.113.9");
  assert.equal(limitKey("2001:db8:aa:1::5"), "2001:db8:aa:1::/64");
  assert.equal(limitKey("2001:0db8:00aa:0001:ffff:1:2:3"), "2001:db8:aa:1::/64", "two addresses in one /64 share a key");
  assert.equal(limitKey("2001:db8::1"), "2001:db8:0:0::/64");
});

test("POST bodies must be declared as JSON", async () => {
  const { requireJson } = await import("../src/http.ts");
  const req = (type?: string) => ({ headers: type ? { "content-type": type } : {} }) as never;
  assert.doesNotThrow(() => requireJson(req("application/json; charset=utf-8")));
  assert.throws(() => requireJson(req("text/plain")), (e) => e instanceof HttpError && e.status === 415);
  assert.throws(() => requireJson(req()), (e) => e instanceof HttpError && e.status === 415);
});

test("a request URL that does not parse gives null, not a throw", () => {
  const req = (url: string) => ({ url }) as IncomingMessage;
  assert.equal(requestUrl(req("/api/status?x=1"))?.pathname, "/api/status");
  assert.equal(requestUrl(req("//:99999")), null);
});
