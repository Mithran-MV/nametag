import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { clientIp, HttpError, ReadLimiter, serveStatic } from "../src/http.ts";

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
