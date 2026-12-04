import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";

import { WebSocket } from "ws";

import { parseToClient, parseToServer, type ToClient } from "../../web/src/play/presence-protocol.ts";
import { attachPresence, originAllowed, type PresenceOptions } from "../src/presence.ts";

const servers: { server: Server; close: () => void }[] = [];
after(() => {
  for (const s of servers) {
    s.close();
    s.server.close();
  }
});

async function town(opts: PresenceOptions = {}) {
  const server = createServer((_req, res) => res.end("ok"));
  const presence = attachPresence(server, opts);
  servers.push({ server, close: presence.close });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}/ws`, port, presence };
}

/** A test visitor: its socket, every message it got, and a wait for the next one that matches. */
async function visitor(url: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(url, { headers });
  const got: ToClient[] = [];
  const waiters: { want: (m: ToClient) => boolean; done: (m: ToClient) => void }[] = [];
  ws.on("message", (d) => {
    const m = parseToClient(d.toString());
    assert.ok(m, `the server sent something the protocol does not allow: ${d.toString()}`);
    got.push(m);
    for (const w of [...waiters]) if (w.want(m)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.done(m);
    }
  });
  await new Promise<void>((ok, fail) => {
    ws.once("open", ok);
    ws.once("unexpected-response", (_req, res) => fail(new Error(`refused: ${res.statusCode}`)));
    ws.once("error", fail);
  });
  const next = (want: (m: ToClient) => boolean, ms = 2000) =>
    new Promise<ToClient>((done, fail) => {
      const hit = got.find(want);
      if (hit) return done(hit);
      waiters.push({ want, done });
      setTimeout(() => fail(new Error("no such message in time")), ms).unref();
    });
  const send = (m: unknown) => ws.send(typeof m === "string" ? m : JSON.stringify(m));
  return { ws, got, next, send };
}

const refusedWith = (url: string, headers: Record<string, string> = {}) =>
  new Promise<number>((done, fail) => {
    const ws = new WebSocket(url, { headers });
    ws.once("unexpected-response", (_req, res) => done(res.statusCode ?? 0));
    ws.once("open", () => fail(new Error("it connected")));
    ws.once("error", () => {});
  });

test("the protocol takes only walkable cells, the six characters and the fixed emotes", () => {
  assert.deepEqual(parseToServer('{"t":"hello","look":85,"x":18,"y":21}'), { t: "hello", look: 85, x: 18, y: 21 });
  assert.equal(parseToServer('{"t":"hello","look":96,"x":18,"y":21}'), null, "the knight is not a character a visitor can pick");
  assert.equal(parseToServer('{"t":"move","x":10,"y":11}'), null, "a roof is not walkable");
  assert.equal(parseToServer('{"t":"move","x":18.5,"y":21}'), null);
  assert.equal(parseToServer('{"t":"move","x":99,"y":21}'), null);
  assert.equal(parseToServer('{"t":"emote","e":"wave"}')?.t, "emote");
  assert.equal(parseToServer('{"t":"emote","e":"<script>"}'), null);
  assert.equal(parseToServer('{"t":"say","text":"hello"}'), null, "there is no free text");
  assert.equal(parseToServer(`{"t":"move","x":18,"y":21,"pad":"${"x".repeat(300)}"}`), null, "too long");
  assert.equal(parseToServer("not json"), null);
});

test("a page from another site cannot connect; the site's own page and a local dev page can", () => {
  assert.equal(originAllowed("https://nametag.example", "127.0.0.1:3310", "nametag.example"), true);
  assert.equal(originAllowed("https://evil.example", "127.0.0.1:3310", "nametag.example"), false);
  assert.equal(originAllowed("http://localhost:5174", "nametag.example", undefined), true);
  assert.equal(originAllowed("null", "nametag.example", undefined), false);
  assert.equal(originAllowed(undefined, "nametag.example", undefined), true);
});

test("visitors see each other arrive, walk, wave and leave", async () => {
  const { url, presence } = await town();
  const a = await visitor(url);
  a.send({ t: "hello", look: 85, x: 18, y: 21 });
  const wa = (await a.next((m) => m.t === "welcome")) as Extract<ToClient, { t: "welcome" }>;
  assert.deepEqual(wa.peers, []);

  const b = await visitor(url);
  b.send({ t: "hello", look: 110, x: 18, y: 20 });
  const wb = (await b.next((m) => m.t === "welcome")) as Extract<ToClient, { t: "welcome" }>;
  assert.deepEqual(wb.peers, [{ id: wa.id, look: 85, x: 18, y: 21 }]);
  assert.deepEqual(await a.next((m) => m.t === "join"), { t: "join", peer: { id: wb.id, look: 110, x: 18, y: 20 } });
  assert.equal(presence.count(), 2);

  b.send({ t: "move", x: 18, y: 19 });
  assert.deepEqual(await a.next((m) => m.t === "move"), { t: "move", id: wb.id, x: 18, y: 19 });
  b.send({ t: "emote", e: "wave" });
  assert.deepEqual(await a.next((m) => m.t === "emote"), { t: "emote", id: wb.id, e: "wave" });
  // An invalid move is dropped, and the sender never hears its own moves back.
  b.send({ t: "move", x: 10, y: 11 });
  b.send({ t: "move", x: 18, y: 18 });
  await a.next((m) => m.t === "move" && m.y === 18);
  assert.equal(a.got.filter((m) => m.t === "move").length, 2);
  assert.equal(b.got.filter((m) => m.t === "move").length, 0);

  b.ws.close();
  assert.deepEqual(await a.next((m) => m.t === "leave"), { t: "leave", id: wb.id });
  a.ws.close();
});

test("one IP holds a few connections at most, and the town has a cap", async () => {
  const { url } = await town({ maxPerIp: 2, maxTotal: 10 });
  const one = await visitor(url);
  const two = await visitor(url);
  assert.equal(await refusedWith(url), 429);
  one.ws.close();
  await new Promise((r) => one.ws.once("close", r));
  await new Promise((r) => setTimeout(r, 50));
  const three = await visitor(url); // the freed slot is usable again
  two.ws.close();
  three.ws.close();
});

test("a visitor who floods is cut off, and one who never says hello is let go", async () => {
  const { url } = await town({ perWindow: 5, windowMs: 10_000, helloMs: 150 });
  const loud = await visitor(url);
  loud.send({ t: "hello", look: 85, x: 18, y: 21 });
  const closed = new Promise<number>((r) => loud.ws.once("close", (code) => r(code)));
  for (let i = 0; i < 8; i++) loud.send({ t: "emote", e: "wave" });
  assert.equal(await closed, 1008);

  const quiet = await visitor(url);
  assert.equal(await new Promise<number>((r) => quiet.ws.once("close", (code) => r(code))), 1008);
});

test("only /ws upgrades, and a foreign page is refused", async () => {
  const { port } = await town();
  assert.equal(await refusedWith(`ws://127.0.0.1:${port}/other`), 404);
  assert.equal(await refusedWith(`ws://127.0.0.1:${port}/ws`, { origin: "https://evil.example" }), 403);
});

test("an upgrade with a URL that does not parse is refused, and the server stays up", async () => {
  const { port } = await town();
  const { connect } = await import("node:net");
  const reply = await new Promise<string>((done, fail) => {
    const s = connect(port, "127.0.0.1", () =>
      s.write("GET //:99999 HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"),
    );
    let got = "";
    s.on("data", (d) => (got += d.toString()));
    s.on("close", () => done(got));
    s.on("error", fail);
  });
  assert.match(reply, /^HTTP\/1\.1 400 /);
  const after = await visitor(`ws://127.0.0.1:${port}/ws`);
  after.ws.close();
});
