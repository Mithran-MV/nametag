import type { FeedRow, Status, Tier } from "../../api.ts";
import { decimalsOf, pct, tierName, units } from "../../format.ts";

/**
 * What the village plays for each event the hook emitted on Sepolia (the rows of /api/feed). Pure, so it is
 * tested in node. The village never moves anyone for decoration: every beat here is one row of the feed.
 */

/** Who an event is about, and which Tiny Dungeon character plays them. */
export type Who = {
  /** One key per character in the village: a fleet label, "anon", "mover", "you", or a visitor's account or name. */
  key: string;
  role: "fleet" | "anon" | "mover" | "visitor" | "you";
  /** A short label for the character's name tag. */
  label: string;
  /** The ENS name the event carries, if any. */
  name: string | null;
  frame: number;
};

/** `name` is the name the hook's event itself carries, which can differ from the character's (a fleet account swapping with no name). */
type BeatBase = { id: string; who: Who; name: string | null; tx: string; time?: number; replay: boolean };
export type Beat =
  | (BeatBase & { kind: "swap"; tier: Tier; feePips: number; lpFee: string; tokenIn: "ntUSD" | "ntETH"; amountIn: string })
  | (BeatBase & { kind: "graded"; toxic: boolean; score: number; graded: number })
  | (BeatBase & { kind: "blocked" })
  | (BeatBase & { kind: "enrolled" })
  | (BeatBase & { kind: "unenrolled" });

/** Tiny Dungeon frames: the ranger, the villager and the bald one are the fleet; the hood is the trader with no name. */
export const FRAME = {
  steady: 112,
  "steady-2": 88,
  sniper: 86,
  anon: 111,
  mover: 87,
  you: 85,
  knight: 96,
  oracle: 84,
} as const;
/** Faces for anyone else, kept apart from the keepers' (map.ts KEEPER) so a passer-by never looks like the clerk. */
const VISITORS = [108, 109, 110];

export const rowId = (r: Pick<FeedRow, "tx" | "logIndex">) => `${r.tx}:${r.logIndex}`;

const lower = (s?: string | null) => s?.toLowerCase();
const shortName = (name: string) => name.split(".")[0];

function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export type Cast = {
  fleet: Status["fleet"];
  /** The connected account, when a wallet is connected. */
  you?: string;
  /** The connected account's own name, when it has one. */
  yourName?: string;
  /** Name to account, learned from the feed's own Enrolled and Swap rows. */
  accountOf: Map<string, string>;
};

/** Every name the feed ties to an account: Enrolled rows name the account, named swaps carry their sender. */
export function accountsOf(rows: FeedRow[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    if (!r.name) continue;
    if (r.kind === "enrolled") out.set(r.name, r.account.toLowerCase());
    else if (r.kind === "swap" && r.sender && !out.has(r.name)) out.set(r.name, r.sender.toLowerCase());
  }
  return out;
}

/** A fleet agent's character: by its label, so a clone grown after a block gets a face of its own. */
export function fleetWho(f: Status["fleet"][number]): Who {
  const frame = (FRAME as Record<string, number>)[f.label] ?? VISITORS[hashOf(f.label) % VISITORS.length];
  return { key: f.label, role: "fleet", label: f.label, name: f.name, frame };
}

export const ANON: Who = { key: "anon", role: "anon", label: "no name", name: null, frame: FRAME.anon };
export const MOVER: Who = { key: "mover", role: "mover", label: "informed flow", name: null, frame: FRAME.mover };

/** The character an event belongs to. */
export function whoOf(row: FeedRow, cast: Cast): Who {
  const name = row.name;
  const sender = row.kind === "swap" ? lower(row.sender) : row.kind === "enrolled" ? lower(row.account) : undefined;
  const account = sender ?? (name ? cast.accountOf.get(name) : undefined);
  const you = lower(cast.you);
  if ((you && account === you) || (name && name === cast.yourName)) return { key: "you", role: "you", label: "You", name, frame: FRAME.you };

  const fleet = cast.fleet.find((a) => (name && a.name === name) || (account && a.account.toLowerCase() === account));
  if (fleet) return fleetWho(fleet);

  const tag = row.kind === "swap" ? (row.senderLabel ?? "") : "";
  if (!name && /\(mover\)/.test(tag)) return MOVER;
  // An event that names a node the server could not resolve is still someone's identity, not the trader with no name.
  const node = row.node ?? undefined;
  if (!name && !account && node) return { key: node, role: "visitor", label: "unresolved", name: null, frame: VISITORS[hashOf(node) % VISITORS.length] };
  if (!name && (/\(anon\)/.test(tag) || !account)) return ANON;

  const key = account ?? name!;
  return { key, role: "visitor", label: name ? shortName(name) : node ? "unresolved" : "no name", name, frame: VISITORS[hashOf(key) % VISITORS.length] };
}

export function beatOf(row: FeedRow, cast: Cast, replay = false): Beat {
  const base = { id: rowId(row), who: whoOf(row, cast), name: row.name, tx: row.tx, time: row.time, replay };
  switch (row.kind) {
    case "swap":
      return { ...base, kind: "swap", tier: row.tier, feePips: row.feePips, lpFee: row.lpFee, tokenIn: row.tokenIn, amountIn: row.amountIn };
    case "graded":
      return { ...base, kind: "graded", toxic: row.toxic, score: row.score, graded: row.graded };
    default:
      return { ...base, kind: row.kind };
  }
}

/** Rows the village has not played yet, oldest first. `rows` is the feed: newest first. */
export function unseen(rows: FeedRow[], seen: Set<string>): FeedRow[] {
  return swapFirst(rows.filter((r) => !seen.has(rowId(r))).reverse());
}

/**
 * Within one transaction the swap plays first. The hook emits the grades and any block it ran inside
 * `beforeSwap` ahead of the swap's own event, but they are what the swap set off: an agent blocked by its own
 * swap pays the stranger's fee for that swap and then goes to the lock-up, instead of walking back out of it.
 */
function swapFirst(rows: FeedRow[]): FeedRow[] {
  const out: FeedRow[] = [];
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && rows[j].tx === rows[i].tx) j++;
    const tx = rows.slice(i, j);
    out.push(...tx.filter((r) => r.kind === "swap"), ...tx.filter((r) => r.kind !== "swap"));
    i = j;
  }
  return out;
}

/** What plays when the page opens: the last few swaps, oldest first, each with the grade that followed it. */
export function replayOf(rows: FeedRow[], swaps = 4): FeedRow[] {
  const out: FeedRow[] = [];
  let n = 0;
  for (let i = 0; i < rows.length && n < swaps; i++) {
    const r = rows[i];
    if (r.kind !== "swap") continue;
    n++;
    // The grade of a swap lands in a later block, so it sits above the swap in a newest-first feed.
    const grade = rows.slice(Math.max(0, i - 3), i).find((g) => g.kind === "graded" && g.name !== null && g.name === r.name);
    if (grade && !out.includes(grade)) out.unshift(grade);
    out.unshift(r);
  }
  return out;
}

/** The fleet agents the hook has blocked: they start the visit in the lock-up. */
export function blockedNames(rows: FeedRow[]): Set<string> {
  return new Set(rows.filter((r) => r.kind === "blocked" && r.name).map((r) => r.name!));
}

/** The latest tier the hook charged each character, for the colour of its name tag. */
export function lastTiers(rows: FeedRow[], cast: Cast): Map<string, Tier> {
  const out = new Map<string, Tier>();
  for (const r of rows) {
    // A block is permanent, so it wins over any swap, even a later one from the same account with no name.
    if (r.kind === "blocked" && r.name) out.set(whoOf(r, cast).key, "BLOCKED");
    if (r.kind !== "swap") continue;
    const who = whoOf(r, cast);
    if (!out.has(who.key)) out.set(who.key, r.tier);
  }
  return out;
}

/** The fee the LPs earned on a swap, readable: the hook's lpFee is in the input token's base units. */
export const lpEarned = (b: Extract<Beat, { kind: "swap" }>) => `${units(b.lpFee, decimalsOf(b.tokenIn), 4)} ${b.tokenIn}`;

/** The stamp the knight shows over the gate for a priced swap. */
export const stampOf = (b: Extract<Beat, { kind: "swap" }>) => `${tierName[b.tier]} · ${pct(b.feePips)}`;

/** Who a swap line is about: the name the event carries, or, without one, whose account it came from. */
function swapper(b: Beat): string {
  if (b.name) return b.name;
  switch (b.who.role) {
    case "you":
      return "You, with no name,";
    case "mover":
      return "The informed-flow script, with no name,";
    case "fleet":
      return `${b.who.label}'s account, with no name,`;
    default:
      return b.who.label === "unresolved" ? "An agent whose name did not resolve" : "A trader with no name";
  }
}

/** One line for the village's log, in plain words. */
export function lineOf(b: Beat): string {
  const who = b.name ?? "an agent whose name did not resolve";
  switch (b.kind) {
    case "swap":
      return `${swapper(b)} swapped ${units(b.amountIn, decimalsOf(b.tokenIn), 2)} ${b.tokenIn} at the ${tierName[b.tier].toLowerCase()} fee, ${pct(b.feePips)}. The pool's LPs earned ${lpEarned(b)}.`;
    case "graded":
      // The Graded event names the agent, not which of its queued trades was graded.
      return `The pool graded an earlier trade by ${who}: ${b.toxic ? "toxic" : "clean"}, score ${b.score} after ${b.graded} graded.`;
    case "blocked":
      return `The hook blocked ${who}. Every swap under that name now reverts.`;
    case "enrolled":
      return `${b.name ?? "An agent whose name did not resolve"} enrolled with its name tag.`;
    case "unenrolled":
      return `${b.name ?? "An agent whose name did not resolve"} lost its name tag: it is no longer enrolled, so the name gets no tier.`;
  }
}
