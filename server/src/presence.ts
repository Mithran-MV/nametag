import { randomBytes } from "node:crypto";
import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";

import { WebSocketServer, type RawData, type WebSocket } from "ws";

import { EMOTE_GAP_MS, MAX_MESSAGE, parseToServer, type Peer, type ToClient } from "../../web/src/play/presence-protocol.ts";
import { clientIp, requestUrl } from "./http.ts";

/**
 * Other visitors, live (ADR-0009): a WebSocket at /ws on the page's own server. It relays where each
 * visitor stands and the emotes they pick from a fixed list, and nothing else: no names, no free text, no
 * chain access, no keys. Every limit is here, because the port is public through the proxy:
 * - a few connections per IP and a cap for the whole town;
 * - a message rate limit per connection, and a size cap on each message;
 * - a page from another site cannot connect (Origin check);
 * - a connection that never says hello, or stops answering pings, is closed.
 */
export type PresenceOptions = {
  maxPerIp?: number;
  maxTotal?: number;
  /** Messages allowed per connection in each window; past it the connection is closed. */
  perWindow?: number;
  windowMs?: number;
  heartbeatMs?: number;
  helloMs?: number;
  /** The least time between two emotes from one visitor; faster ones are dropped. */
  emoteGapMs?: number;
};

type Conn = Peer & { ip: string; ready: boolean; alive: boolean; hits: number[]; lastEmote: number };

/** A page may connect from the site that served it, or from a local dev server. */
export function originAllowed(origin: string | undefined, host: string | undefined, forwardedHost: string | string[] | undefined): boolean {
  if (origin === undefined) return true; // not a browser; the limits still apply
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return false;
  }
  if (o.hostname === "localhost" || o.hostname === "127.0.0.1") return true;
  const fwd = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  const served = (fwd ?? host ?? "").split(",")[0].trim().toLowerCase();
  return served !== "" && o.host.toLowerCase() === served;
}

function refuse(socket: Duplex, status: number) {
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function attachPresence(server: Server, opts: PresenceOptions = {}) {
  const { maxPerIp = 4, maxTotal = 150, perWindow = 40, windowMs = 5_000, heartbeatMs = 25_000, helloMs = 10_000, emoteGapMs = EMOTE_GAP_MS } = opts;
  // The library's own cap is a backstop: a frame over 1 KB closes the connection before it is read.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false, clientTracking: false });
  const conns = new Map<WebSocket, Conn>();
  const perIp = new Map<string, number>();

  const send = (ws: WebSocket, m: ToClient) => {
    // A visitor too slow to keep up misses moves rather than holding the server's memory.
    if (ws.readyState === ws.OPEN && ws.bufferedAmount < 64 * 1024) ws.send(JSON.stringify(m));
  };
  const others = (from: WebSocket, m: ToClient) => {
    for (const [ws, c] of conns) if (ws !== from && c.ready) send(ws, m);
  };

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // A reset from the visitor's side must never reach the process as an unhandled error.
    socket.on("error", () => socket.destroy());
    const url = requestUrl(req);
    if (!url) return refuse(socket, 400);
    if (url.pathname !== "/ws") return refuse(socket, 404);
    if (!originAllowed(req.headers.origin, req.headers.host, req.headers["x-forwarded-host"])) return refuse(socket, 403);
    const ip = clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]);
    if (conns.size >= maxTotal || (perIp.get(ip) ?? 0) >= maxPerIp) return refuse(socket, 429);
    // Counted now, before the handshake finishes, so a burst of upgrades from one IP cannot slip past the cap.
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    let counted = true;
    const uncount = () => {
      if (!counted) return;
      counted = false;
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n > 0) perIp.set(ip, n);
      else perIp.delete(ip);
    };
    socket.once("close", uncount);
    wss.handleUpgrade(req, socket, head, (ws) => join(ws, ip, uncount));
  });

  function join(ws: WebSocket, ip: string, uncount: () => void) {
    const c: Conn = { id: randomBytes(5).toString("hex"), look: 0, x: 0, y: 0, ip, ready: false, alive: true, hits: [], lastEmote: 0 };
    conns.set(ws, c);
    const hello = setTimeout(() => !c.ready && ws.close(1008, "say hello"), helloMs);
    ws.on("pong", () => (c.alive = true));
    ws.on("message", (data: RawData, binary: boolean) => {
      const now = Date.now();
      c.hits = c.hits.filter((t) => t > now - windowMs);
      c.hits.push(now);
      if (c.hits.length > perWindow) return ws.close(1008, "too many messages");
      if (binary) return;
      const text = data.toString();
      if (text.length > MAX_MESSAGE) return;
      const m = parseToServer(text);
      if (!m) return;
      if (m.t === "hello") {
        if (c.ready) return;
        Object.assign(c, { look: m.look, x: m.x, y: m.y, ready: true });
        clearTimeout(hello);
        send(ws, { t: "welcome", id: c.id, peers: [...conns.values()].filter((p) => p.ready && p !== c).map(({ id, look, x, y }) => ({ id, look, x, y })) });
        others(ws, { t: "join", peer: { id: c.id, look: c.look, x: c.x, y: c.y } });
      } else if (!c.ready) return;
      else if (m.t === "move") {
        if (m.x === c.x && m.y === c.y) return;
        c.x = m.x;
        c.y = m.y;
        others(ws, { t: "move", id: c.id, x: c.x, y: c.y });
      } else if (m.t === "emote") {
        if (now - c.lastEmote < emoteGapMs) return;
        c.lastEmote = now;
        others(ws, { t: "emote", id: c.id, e: m.e });
      }
    });
    ws.on("close", () => {
      clearTimeout(hello);
      conns.delete(ws);
      uncount();
      if (c.ready) others(ws, { t: "leave", id: c.id });
    });
    ws.on("error", () => ws.terminate());
  }

  // A connection that stops answering pings (a closed laptop, a dropped phone) is let go.
  const beat = setInterval(() => {
    for (const [ws, c] of conns) {
      if (!c.alive) {
        ws.terminate();
        continue;
      }
      c.alive = false;
      ws.ping();
    }
  }, heartbeatMs);
  beat.unref();

  return {
    /** Visitors who have said hello. */
    count: () => [...conns.values()].filter((c) => c.ready).length,
    close: () => {
      clearInterval(beat);
      for (const ws of conns.keys()) ws.terminate();
      wss.close();
    },
  };
}
