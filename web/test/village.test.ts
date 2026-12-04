import assert from "node:assert/strict";
import { test } from "node:test";

import type { FeedRow, Status } from "../src/api.ts";
import { castWalkable, COLS, findPath, groundFrame, HOME, PIECES, PLACES, placeNear, ROWS, SPARE, SPOT, standFor, walkable } from "../src/play/village/map.ts";
import { accountsOf, beatOf, blockedNames, lastTiers, lineOf, replayOf, rowId, unseen, whoOf, type Cast } from "../src/play/village/story.ts";

const STEADY = "0xb836A89623f2EddA61d5a29Ed1A51B3620DE3583";
const SNIPER = "0x0572EE0fdae68b38f02C3751707D862e135d689C";
const STEADY2 = "0xd965344bAAD7ABFd607629C7D380aD3de38CEb0c";
const VISITOR = "0x00000000000000000000000000000000000000aa";
const fleet: Status["fleet"] = [
  { label: "steady", name: "steady.nametag.eth", account: STEADY, agentId: "1" },
  { label: "sniper", name: "sniper.nametag.eth", account: SNIPER, agentId: "2" },
  { label: "steady-2", name: "steady-2.nametag.eth", account: STEADY2, agentId: "3" },
];

let n = 0;
const base = () => ({ block: String(100 + n), tx: `0x${(++n).toString(16).padStart(64, "0")}` as const, logIndex: 0, time: 1_796_000_000 + n });
const swap = (name: string | null, more: Partial<Extract<FeedRow, { kind: "swap" }>> = {}): FeedRow => ({
  ...base(),
  kind: "swap",
  name,
  node: null,
  tier: name ? "TRUSTED" : "ANON",
  feePips: name ? 500 : 10_000,
  tokenIn: "ntUSD",
  amountIn: "100000000",
  amountOut: "1",
  lpFee: name ? "50000" : "1000000",
  ...more,
});
const graded = (name: string, toxic = false): FeedRow => ({ ...base(), kind: "graded", name, node: "0x01", toxic, score: 7, graded: 18, allowance: "0" });
const cast = (rows: FeedRow[], you?: string): Cast => ({ fleet, you, accountOf: accountsOf(rows) });

// ------------------------------------------------------------------ the map

test("every place can be reached from where the visitor starts", () => {
  for (const p of PLACES) assert.ok(standFor(p, SPOT.playerStart), `${p.id} is unreachable`);
});

test("standing next to a place is standing at it, and the regulars' spots are open ground", () => {
  const gate = standFor(PLACES.find((p) => p.id === "gate")!, SPOT.playerStart)!;
  assert.equal(placeNear(gate.cell)?.id, "gate");
  for (const [who, c] of Object.entries(HOME)) assert.ok(walkable(c), `${who}'s spot is blocked`);
  for (const c of SPARE) assert.ok(walkable(c), `spare spot ${c.x},${c.y} is blocked`);
  assert.ok(walkable(SPOT.gateFront) && walkable(SPOT.shopDoor) && walkable(SPOT.playerStart) && walkable(SPOT.roadIn) && walkable(SPOT.roadEnd));
  // the visitor starts at the signpost, with the bank one step away
  assert.equal(placeNear(SPOT.playerStart)?.id, "sign");
});

test("the keepers, the buildings and the lock-up's cell are not walkable for the visitor", () => {
  assert.equal(walkable(SPOT.knight), false);
  assert.equal(walkable({ x: 10, y: 11 }), false); // inside the shop
  assert.equal(walkable({ x: 15, y: 20 }), false); // the banker
  assert.equal(walkable(SPOT.lockupCell), false);
  assert.equal(walkable({ x: -1, y: 0 }), false);
  assert.equal(walkable({ x: COLS, y: ROWS - 1 }), false);
});

test("no tree or prop stands on a path, and no two pieces share a tile at the same depth", () => {
  const seen = new Set<string>();
  for (const p of PIECES) {
    if (p.stack !== undefined && !p.solid) continue; // a potion on the table, drawn over it
    const key = `${p.sheet}:${p.x},${p.y}:${p.stack ?? "-"}`;
    assert.ok(!seen.has(key), `two pieces at ${key}`);
    seen.add(key);
  }
  for (let y = 12; y < ROWS; y++) for (const x of [17, 18]) assert.ok(walkable({ x, y }), `the road is blocked at ${x},${y}`);
  for (let x = 8; x <= 27; x++) for (const y of [13, 14]) assert.ok(walkable({ x, y }), `the street is blocked at ${x},${y}`);
});

test("paths are shortest and four-way, and the cast can walk a blocked agent into the lock-up", () => {
  const p = findPath({ x: 18, y: 16 }, { x: 18, y: 13 });
  assert.deepEqual(p, [
    { x: 18, y: 15 },
    { x: 18, y: 14 },
    { x: 18, y: 13 },
  ]);
  assert.deepEqual(findPath(SPOT.playerStart, SPOT.lockupCell), []);
  const escort = findPath(SPOT.gateFront, SPOT.lockupCell, castWalkable);
  assert.deepEqual(escort.at(-1), SPOT.lockupCell);
  assert.ok(findPath(SPOT.roadIn, SPOT.gateFront, castWalkable).length > 0);
});

test("the dirt paths pick their edge tiles from their neighbours", () => {
  assert.equal(groundFrame(14, 10), 12); // the plaza's top-left corner
  assert.equal(groundFrame(17, 10), 25); // open to the gate above it
  assert.equal(groundFrame(8, 13), 12); // the street's left end
  assert.equal(groundFrame(18, 16), 26); // the road's right edge
  assert.equal(groundFrame(18, ROWS - 1), 26); // the road runs off the map's south edge
  assert.equal(groundFrame(15, 5), 109); // the courtyard floor
});

// ------------------------------------------------------------------ the events

test("each event plays the right character", () => {
  const rows = [
    swap("steady-2.nametag.eth", { sender: STEADY2, senderLabel: "demo agent steady-2" }),
    swap(null, { sender: "0xd39fb1e8a73e9922d112b5bbf0629f2680ef8d15", senderLabel: "demo trader with no name (anon)" }),
    swap(null, { sender: "0xdefb771400000000000000000000000000000000", senderLabel: "scripted informed flow (mover)" }),
    swap(null),
    { ...base(), kind: "enrolled", name: "alice.nametag.eth", node: "0x02", account: VISITOR, agentId: "9" } as FeedRow,
    graded("alice.nametag.eth"),
    graded("sniper.nametag.eth", true),
  ];
  const c = cast(rows);
  assert.deepEqual(
    rows.map((r) => whoOf(r, c).key),
    ["steady-2", "anon", "mover", "anon", VISITOR, VISITOR, "sniper"],
  );
  assert.equal(whoOf(rows[0], c).frame, 88);
  assert.equal(whoOf(rows[4], c).label, "alice");
  // the same visitor wears the same face for every event
  assert.equal(whoOf(rows[4], c).frame, whoOf(rows[5], c).frame);
});

test("the connected account's own events play the visitor's character", () => {
  const rows = [swap(null, { sender: VISITOR, senderLabel: "visitor" }), graded("alice.nametag.eth")];
  const c: Cast = { ...cast(rows, VISITOR.toUpperCase().replace("0X", "0x")), yourName: "alice.nametag.eth" };
  assert.deepEqual(
    rows.map((r) => whoOf(r, c).key),
    ["you", "you"],
  );
});

test("the replay is the last few swaps, oldest first, each with the grade that followed it", () => {
  // newest first, as /api/feed sends them
  const s1 = swap("steady-2.nametag.eth", { sender: STEADY2 });
  const g1 = graded("steady-2.nametag.eth");
  const s2 = swap(null);
  const s3 = swap("steady-2.nametag.eth", { sender: STEADY2 });
  const g3 = graded("steady-2.nametag.eth");
  const feed = [g3, s3, s2, g1, s1];
  assert.deepEqual(replayOf(feed, 4).map(rowId), [s1, g1, s2, s3, g3].map(rowId));
  assert.deepEqual(replayOf(feed, 1).map(rowId), [s3, g3].map(rowId));
});

test("only rows the village has not played come through, oldest first", () => {
  const [a, b, c] = [swap(null), swap(null), swap(null)];
  const seen = new Set([rowId(a)]);
  assert.deepEqual(unseen([c, b, a], seen).map(rowId), [b, c].map(rowId));
});

test("a blocked fleet agent starts in the lock-up and wears the blocked tag", () => {
  const rows: FeedRow[] = [{ ...base(), kind: "blocked", name: "sniper.nametag.eth", node: "0x03" }, swap("sniper.nametag.eth", { sender: SNIPER, tier: "PROBATION" })];
  assert.deepEqual([...blockedNames(rows)], ["sniper.nametag.eth"]);
  assert.equal(lastTiers(rows, cast(rows)).get("sniper"), "BLOCKED");
});

test("each beat reads as one plain line", () => {
  const rows = [swap(null), swap("steady-2.nametag.eth", { sender: STEADY2, tokenIn: "ntUSD", amountIn: "50000000", lpFee: "25000" }), graded("steady-2.nametag.eth", true)];
  const c = cast(rows);
  const lines = rows.map((r) => lineOf(beatOf(r, c)));
  assert.equal(lines[0], "A trader with no name swapped 100 ntUSD at the anonymous fee, 1.00%. The pool's LPs earned 1 ntUSD.");
  assert.equal(lines[1], "steady-2.nametag.eth swapped 50 ntUSD at the trusted fee, 0.05%. The pool's LPs earned 0.025 ntUSD.");
  assert.equal(lines[2], "The pool graded an earlier trade by steady-2.nametag.eth: toxic, score 7 after 18 graded.");
});

test("an agent blocked by its own swap pays the stranger's fee first, then goes to the lock-up, and stays blocked", () => {
  // One transaction, as the hook emits it: the grade and the block from beforeSwap, then the swap, priced with no name.
  const tx = base().tx;
  const g: FeedRow = { ...base(), tx, logIndex: 1, kind: "graded", name: "sniper.nametag.eth", node: "0x03", toxic: true, score: -5, graded: 4, allowance: "0" };
  const b: FeedRow = { ...base(), tx, logIndex: 2, kind: "blocked", name: "sniper.nametag.eth", node: "0x03" };
  const s = { ...swap(null, { sender: SNIPER }), tx, logIndex: 3 };
  const earlier = swap("sniper.nametag.eth", { sender: SNIPER, tier: "PROBATION" });
  const feed = [s, b, g, earlier]; // newest first
  assert.deepEqual(unseen(feed, new Set([rowId(earlier)])).map((r) => r.kind), ["swap", "graded", "blocked"]);
  const c = cast(feed);
  assert.equal(lastTiers(feed, c).get("sniper"), "BLOCKED");
  assert.equal(lineOf(beatOf(s, c)), "sniper's account, with no name, swapped 100 ntUSD at the anonymous fee, 1.00%. The pool's LPs earned 1 ntUSD.");
});

test("an event whose name did not resolve plays its own character, not the trader with no name", () => {
  const g: FeedRow = { ...base(), kind: "graded", name: null, node: "0x0a", toxic: false, score: 3, graded: 1, allowance: "0" };
  const c = cast([g]);
  const who = whoOf(g, c);
  assert.equal(who.key, "0x0a");
  assert.equal(who.label, "unresolved");
  assert.equal(lineOf(beatOf(g, c)), "The pool graded an earlier trade by an agent whose name did not resolve: clean, score 3 after 1 graded.");
});
