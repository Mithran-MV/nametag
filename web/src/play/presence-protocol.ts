import { walkable } from "./village/map.ts";

/**
 * What visitors' pages and the server say to each other at /ws (ADR-0009): who is in town, where they stand,
 * and a few fixed emotes. There is no free text and no name: a name would need a signature to prove, and a
 * public demo must not be a place to post anything. Pure, so the server and the page share it and node tests it.
 */

/** The characters a visitor can pick on the title screen. */
export const LOOK_FRAMES = [85, 108, 109, 110, 121, 120] as const;

export const EMOTES = { wave: "👋", heart: "❤️", happy: "😄", wow: "😮", yes: "👍", hmm: "🤔" } as const;
export type Emote = keyof typeof EMOTES;
export const EMOTE_NAMES: Record<Emote, string> = { wave: "Wave", heart: "Heart", happy: "Smile", wow: "Wow", yes: "Thumbs up", hmm: "Hmm" };
/** The least time between two emotes from one visitor; the server drops faster ones. */
export const EMOTE_GAP_MS = 800;

export type Peer = { id: string; look: number; x: number; y: number };

export type ToServer = { t: "hello"; look: number; x: number; y: number } | { t: "move"; x: number; y: number } | { t: "emote"; e: Emote };
/** One tick's moves and emotes: `[id, x, y]` and `[id, emote]`. Everyone gets the same tick; a page skips its own id. */
export type Tick = { t: "tick"; moves: [string, number, number][]; emotes: [string, Emote][] };
export type ToClient = { t: "welcome"; id: string; peers: Peer[] } | { t: "join"; peer: Peer } | Tick | { t: "leave"; id: string };

/** How often the server sends what moved: one message per tick for the whole town, not one per step per visitor. */
export const TICK_MS = 200;
/** The most visitors the server lets in; a tick never lists more moves or emotes than this. */
export const MAX_TOWN = 150;

/** The longest message either side sends, in characters. Anything longer is dropped unread. */
export const MAX_MESSAGE = 200;

function objectOf(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE * 64) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A cell a character can stand on: whole numbers, inside the map, not a wall, roof or tree. */
const isCell = (x: unknown, y: unknown): x is number => Number.isInteger(x) && Number.isInteger(y) && walkable({ x: x as number, y: y as number });
const isEmote = (e: unknown): e is Emote => typeof e === "string" && Object.hasOwn(EMOTES, e);
const isLook = (n: unknown) => (LOOK_FRAMES as readonly unknown[]).includes(n);
const isId = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9]{1,16}$/.test(s);

/** A visitor's message, checked field by field; anything else is null and is dropped. */
export function parseToServer(raw: unknown): ToServer | null {
  if (typeof raw === "string" && raw.length > MAX_MESSAGE) return null;
  const o = objectOf(raw);
  if (!o) return null;
  if (o.t === "hello" && isLook(o.look) && isCell(o.x, o.y)) return { t: "hello", look: o.look as number, x: o.x, y: o.y as number };
  if (o.t === "move" && isCell(o.x, o.y)) return { t: "move", x: o.x, y: o.y as number };
  if (o.t === "emote" && isEmote(o.e)) return { t: "emote", e: o.e };
  return null;
}

function peerOf(v: unknown): Peer | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  return isId(p.id) && isLook(p.look) && isCell(p.x, p.y) ? { id: p.id, look: p.look as number, x: p.x, y: p.y as number } : null;
}

/** The server's message, checked the same way, so a page never draws what the protocol does not allow. */
export function parseToClient(raw: unknown): ToClient | null {
  const o = objectOf(raw);
  if (!o) return null;
  switch (o.t) {
    case "welcome":
      return isId(o.id) && Array.isArray(o.peers) ? { t: "welcome", id: o.id, peers: o.peers.map(peerOf).filter((p): p is Peer => p !== null) } : null;
    case "join": {
      const peer = peerOf(o.peer);
      return peer ? { t: "join", peer } : null;
    }
    case "tick": {
      if (!Array.isArray(o.moves) || !Array.isArray(o.emotes) || o.moves.length > MAX_TOWN || o.emotes.length > MAX_TOWN) return null;
      const moves = o.moves.filter((m): m is [string, number, number] => Array.isArray(m) && m.length === 3 && isId(m[0]) && isCell(m[1], m[2]));
      const emotes = o.emotes.filter((m): m is [string, Emote] => Array.isArray(m) && m.length === 2 && isId(m[0]) && isEmote(m[1]));
      return { t: "tick", moves, emotes };
    }
    case "leave":
      return isId(o.id) ? { t: "leave", id: o.id } : null;
    default:
      return null;
  }
}
