import { randomBytes } from "node:crypto";
import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";

import { WebSocketServer, type RawData, type WebSocket } from "ws";

import { EMOTE_GAP_MS, MAX_MESSAGE, MAX_TOWN, parseToServer, TICK_MS, type Emote, type Peer, type ToClient } from "../../web/src/play/presence-protocol.ts";
import { clientIp, requestUrl } from "./http.ts";

/**
 * Other visitors, live (ADR-0009): a WebSocket at /ws on the page's own server. It relays where each
 * visitor stands and the emotes they pick from a fixed list, and nothing else: no names, no free text, no
 * chain access, no keys. Every limit is here, because the port is public through the proxy:
 * - a few connections per IP (an IPv6 /64), a few more per IPv6 /48, and a cap for the whole town;
 * - a message rate limit per connection, and a size cap on each message;
 * - moves and emotes go out once per tick for the whole town, so the work per second does not grow with
 *   every step of every visitor;
 * - a page from another site cannot connect (Origin check);
 * - a connection that never says hello, or stops answering pings, is closed.
 */
export type PresenceOptions = {
  maxPerIp?: number;
  /** Connections per IPv6 /48: one site can hand its machines many /64s. */
  maxPerNet?: number;
  maxTotal?: number;
  tickMs?: number;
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
  // The proxy appends the host it served, so the last entry is the proxy's; earlier ones are the client's.
  const fwd = Array.isArray(forwardedHost) ? forwardedHost.join(",") : forwardedHost;
  const served = ((fwd ?? host ?? "").split(",").at(-1) ?? "").trim().toLowerCase();
  return served !== "" && o.host.toLowerCase() === served;
}

function refuse(socket: Duplex, status: number) {
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** The IPv6 /48 a /64 limit key belongs to, or null for IPv4. */
export function netOf(ipKey: string): string | null {
  return ipKey.endsWith("::/64") ? `${ipKey.split(":").slice(0, 3).join(":")}::/48` : null;
}

export function attachPresence(server: Server, opts: PresenceOptions = {}) {
  // Walking sends about 7 moves a second; the limit leaves room for emotes and for a burst after a network stall.
  const { maxPerIp = 4, maxPerNet = 12, maxTotal = MAX_TOWN, tickMs = TICK_MS, perWindow = 80, windowMs = 5_000, heartbeatMs = 25_000, helloMs = 10_000, emoteGapMs = EMOTE_GAP_MS } = opts;
  // The library's own cap is a backstop: a frame over 1 KB closes the connection before it is read.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false, clientTracking: false });
  const conns = new Map<WebSocket, Conn>();
  const perIp = new Map<string, number>();
  const moved = new Map<string, [string, number, number]>();
  const emoted: [string, Emote][] = [];
  const bump = (key: string | null, by: number) => {
    if (key === null) return;
    const n = (perIp.get(key) ?? 0) + by;
    if (n > 0) perIp.set(key, n);
    else perIp.delete(key);
  };

  const send = (ws: WebSocket, m: ToClient) => {
    sendText(ws, JSON.stringify(m));
  };
  const sendText = (ws: WebSocket, text: string) => {
    // A visitor too slow to keep up misses moves rather than holding the server's memory.
    if (ws.readyState === ws.OPEN && ws.bufferedAmount < 64 * 1024) ws.send(text);
  };
  const others = (from: WebSocket, m: ToClient) => {
    const text = JSON.stringify(m);
    for (const [ws, c] of conns) if (ws !== from && c.ready) sendText(ws, text);
  };

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // A reset from the visitor's side must never reach the process as an unhandled error.
    socket.on("error", () => socket.destroy());
    const url = requestUrl(req);
    if (!url) return refuse(socket, 400);
    if (url.pathname !== "/ws") return refuse(socket, 404);
    if (!originAllowed(req.headers.origin, req.headers.host, req.headers["x-forwarded-host"])) return refuse(socket, 403);
    const ip = clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]);
    const net = netOf(ip);
    if (conns.size >= maxTotal || (perIp.get(ip) ?? 0) >= maxPerIp || (net !== null && (perIp.get(net) ?? 0) >= maxPerNet)) return refuse(socket, 429);
    // Counted now, before the handshake finishes, so a burst of upgrades from one IP cannot slip past the cap.
    bump(ip, 1);
    bump(net, 1);
    let counted = true;
    const uncount = () => {
      if (!counted) return;
      counted = false;
      bump(ip, -1);
      bump(net, -1);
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
        moved.set(c.id, [c.id, c.x, c.y]);
      } else if (m.t === "emote") {
        if (now - c.lastEmote < emoteGapMs) return;
        c.lastEmote = now;
        if (emoted.length < maxTotal) emoted.push([c.id, m.e]);
      }
    });
    ws.on("close", () => {
      clearTimeout(hello);
      conns.delete(ws);
      uncount();
      moved.delete(c.id);
      if (c.ready) others(ws, { t: "leave", id: c.id });
    });
    ws.on("error", () => ws.terminate());
  }

  // Once per tick: everything that moved or emoted since the last one, in one message, serialized once.
  const tick = setInterval(() => {
    if (moved.size === 0 && emoted.length === 0) return;
    const text = JSON.stringify({ t: "tick", moves: [...moved.values()], emotes: emoted.splice(0) } satisfies ToClient);
    moved.clear();
    for (const [ws, c] of conns) if (c.ready) sendText(ws, text);
  }, tickMs);
  tick.unref();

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
      clearInterval(tick);
      for (const ws of conns.keys()) ws.terminate();
      wss.close();
    },
  };
}
