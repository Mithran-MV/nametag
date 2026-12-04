/**
 * The village at /play: a 22 × 13 grid of 16 px tiles from Kenney's Tiny Town and Tiny Dungeon packs (CC0).
 * Pure data and path finding, with no Phaser in it, so it is tested in node (web/test/village.test.ts).
 *
 * Top to bottom: the pool house (a walled courtyard with the well, the pool), its wall and gate, the plaza
 * where the knight (the hook) stands, then the street with the name-tag shop, the hall of records, the
 * trading cart, the notice board, the oracle's desk and the lock-up.
 */

export const COLS = 22;
export const ROWS = 13;
export const TILE = 16;

export type Sheet = "town" | "dungeon";
export type Cell = { x: number; y: number };
/** One tile drawn over the ground. `stack` draws it at another row's depth (a tree top over its trunk). */
export type Piece = { sheet: Sheet; frame: number; x: number; y: number; flipX?: boolean; stack?: number; solid?: boolean };

export type PlaceId = "gate" | "shop" | "demo" | "board" | "hall" | "lockup" | "oracle";
export type Place = {
  id: PlaceId;
  name: string;
  /** What opening it does, in a few words. */
  does: string;
  /** The tiles that make it up: standing on or next to one of them is standing at it. */
  cells: Cell[];
  /** Where its label sits, in tiles (the label's bottom centre). */
  label: { x: number; y: number };
};

const rect = (x0: number, y0: number, x1: number, y1: number): Cell[] => {
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y });
  return out;
};

// ------------------------------------------------------------------ the ground

const isPlaza = (x: number, y: number) => x >= 7 && x <= 14 && y >= 6 && y <= 7;
const isRoad = (x: number, y: number) => (x === 10 || x === 11) && y >= 8 && y <= 13;
const isStreet = (x: number, y: number) => x >= 1 && x <= 20 && y >= 9 && y <= 10;
/** The arch under the gate: dirt runs into it, so the plaza has no edge there. */
const isArch = (x: number, y: number) => (x === 10 || x === 11) && (y === 4 || y === 5);
const isDirt = (x: number, y: number) => isPlaza(x, y) || isRoad(x, y) || isStreet(x, y) || isArch(x, y);
const isCourtyard = (x: number, y: number) => x >= 6 && x <= 15 && y >= 0 && y <= 2;

/** A cheap, stable hash of a cell, so the grass looks hand-placed and the same on every visit. */
function noise(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The ground tile of a cell, from Tiny Town: grass, the dirt paths (a nine-slice picked by neighbours) or the courtyard floor. */
export function groundFrame(x: number, y: number): number {
  if (isCourtyard(x, y)) {
    const row = y === 0 ? 0 : 1;
    const col = x === 6 ? 0 : x === 15 ? 2 : 1;
    return [96, 97, 98, 108, 109, 110][row * 3 + col];
  }
  if (isDirt(x, y) && !isArch(x, y)) {
    const n = isDirt(x, y - 1);
    const s = isDirt(x, y + 1);
    const w = isDirt(x - 1, y);
    const e = isDirt(x + 1, y);
    const row = !n ? 0 : !s ? 2 : 1;
    const col = !w ? 0 : !e ? 2 : 1;
    return [12, 13, 14, 24, 25, 26, 36, 37, 38][row * 3 + col];
  }
  const r = noise(x, y);
  return r < 0.06 ? 2 : r < 0.22 ? 1 : 0;
}

// ------------------------------------------------------------------ what stands on it

const T = (frame: number, x: number, y: number, more: Partial<Piece> = {}): Piece => ({ sheet: "town", frame, x, y, solid: true, ...more });
const D = (frame: number, x: number, y: number, more: Partial<Piece> = {}): Piece => ({ sheet: "dungeon", frame, x, y, solid: true, ...more });
const tallTree = (top: number, x: number, y: number): Piece[] => [T(top, x, y, { stack: y + 1 }), T(top + 12, x, y + 1)];

/** The gate's two top tiles: the scene swaps them between shut (111, 112) and open (113, 114). */
export const GATE_TOP = { x: 10, y: 4, shut: [111, 112], open: [113, 114] } as const;

function wall(): Piece[] {
  const out: Piece[] = [];
  for (let x = 6; x <= 15; x++) {
    out.push(T(x === 6 ? 99 : x === 15 ? 101 : 100, x, 3));
    if (x === 10 || x === 11) continue;
    out.push(T(x === 7 || x === 14 ? 125 : 126, x, 4));
    out.push(T(126, x, 5));
  }
  out.push(T(GATE_TOP.shut[0], 10, 4, { solid: false }), T(GATE_TOP.shut[1], 11, 4, { solid: false }));
  out.push(T(123, 10, 5, { solid: false }), T(124, 11, 5, { solid: false }));
  return out;
}

const house = (x: number, roof: number, walls: [number, number, number]): Piece[] => [
  ...[0, 1, 2].map((i) => T(roof + i, x + i, 6)),
  ...[0, 1, 2].map((i) => T(roof + 12 + i, x + i, 7)),
  ...walls.map((f, i) => T(f, x + i, 8)),
];

export const PIECES: Piece[] = [
  ...wall(),
  // inside the pool house: the well is the pool, the chest and barrels its stores
  T(92, 12, 1, { stack: 2 }),
  T(104, 12, 2),
  D(90, 8, 1),
  T(130, 14, 1),
  T(131, 7, 2),
  // the name-tag shop (red roof, wood) and the hall of records (grey roof, stone)
  ...house(2, 52, [84, 85, 84]),
  ...house(17, 48, [88, 89, 88]),
  T(130, 5, 8),
  T(131, 16, 8),
  // the trading cart (demo swaps) and the notice board (the live feed)
  T(57, 8, 8),
  T(83, 13, 8),
  // the oracle's desk (MCP): the table, then the oracle behind it
  D(72, 4, 11),
  D(84, 4, 12),
  D(115, 4, 11, { solid: false, stack: 12 }),
  // the lock-up: a stone back wall and bars over the cell
  D(57, 17, 11),
  D(58, 18, 11),
  D(59, 19, 11),
  D(76, 17, 12, { stack: 13 }),
  D(77, 18, 12, { stack: 13, solid: false }),
  D(78, 19, 12, { stack: 13 }),
  // the knight at the gate: the hook
  D(96, 12, 6),
  // trees and bushes on the grass
  ...tallTree(4, 0, 0),
  ...tallTree(3, 2, 1),
  T(28, 4, 0),
  T(5, 1, 3),
  ...tallTree(4, 4, 3),
  T(27, 0, 5),
  T(29, 2, 4, { solid: false }),
  ...tallTree(3, 21, 0),
  ...tallTree(4, 19, 1),
  T(27, 17, 0),
  T(5, 20, 3),
  ...tallTree(3, 17, 3),
  T(28, 21, 5),
  T(17, 19, 4, { solid: false }),
  T(28, 0, 11),
  T(5, 1, 12),
  T(29, 7, 12, { solid: false }),
  T(5, 14, 12),
  T(27, 21, 11),
  T(17, 15, 12, { solid: false }),
];

// ------------------------------------------------------------------ places

export const PLACES: Place[] = [
  { id: "gate", name: "The gate", does: "Swap. The knight is the hook: he prices your swap by your name tag", cells: [...rect(10, 4, 11, 5), { x: 12, y: 6 }], label: { x: 11, y: 3.6 } },
  { id: "shop", name: "Name-tag shop", does: "Get a name tag: an ENS name and an ERC-8004 entry", cells: rect(2, 6, 4, 8), label: { x: 3.5, y: 6.2 } },
  { id: "demo", name: "Trading cart", does: "Demo swaps, no wallet needed", cells: [{ x: 8, y: 8 }], label: { x: 8.5, y: 8 } },
  { id: "board", name: "Notice board", does: "Live: every event the hook emits", cells: [{ x: 13, y: 8 }], label: { x: 13.5, y: 8 } },
  { id: "hall", name: "Hall of records", does: "Agents: the fleet and any name's record", cells: rect(17, 6, 19, 8), label: { x: 18.5, y: 6.2 } },
  { id: "lockup", name: "Lock-up", does: "The blocked agent, and the swap it cannot make", cells: rect(17, 11, 19, 12), label: { x: 18.5, y: 11 } },
  { id: "oracle", name: "The oracle", does: "MCP: agents ask what they would pay", cells: rect(4, 11, 4, 12), label: { x: 4.5, y: 11 } },
];

export const placeById = (id: PlaceId) => PLACES.find((p) => p.id === id)!;

// ------------------------------------------------------------------ walking

const SOLID = new Set(PIECES.filter((p) => p.solid).map((p) => `${p.x},${p.y}`));
for (let x = 6; x <= 15; x++) for (const y of [3, 4, 5]) if (!isArch(x, y)) SOLID.add(`${x},${y}`);
// the courtyard's battlements: its back row and both sides
for (let x = 6; x <= 15; x++) SOLID.add(`${x},0`);
for (const y of [1, 2]) SOLID.add(`6,${y}`).add(`15,${y}`);
for (const c of rect(2, 6, 4, 8).concat(rect(17, 6, 19, 8))) SOLID.add(`${c.x},${c.y}`);

export const inside = (c: Cell) => c.x >= 0 && c.y >= 0 && c.x < COLS && c.y < ROWS;
/** Whether the visitor can stand on a cell. The cell inside the lock-up is only for the agent the hook blocked. */
export const walkable = (c: Cell) => inside(c) && !SOLID.has(`${c.x},${c.y}`) && !(c.x === 18 && c.y === 12);

const STEPS: Cell[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

/** The shortest walk from one cell to another, four ways, without the start. Empty when there is none or they are the same. */
export function findPath(from: Cell, to: Cell, canWalk: (c: Cell) => boolean = walkable): Cell[] {
  if (from.x === to.x && from.y === to.y) return [];
  if (!canWalk(to)) return [];
  const key = (c: Cell) => c.y * COLS + c.x;
  const prev = new Map<number, number>([[key(from), -1]]);
  const queue: Cell[] = [from];
  while (queue.length > 0) {
    const c = queue.shift()!;
    for (const s of STEPS) {
      const n = { x: c.x + s.x, y: c.y + s.y };
      if (!canWalk(n) || prev.has(key(n))) continue;
      prev.set(key(n), key(c));
      if (n.x === to.x && n.y === to.y) {
        const path: Cell[] = [];
        for (let k = key(n); k !== key(from); k = prev.get(k)!) path.unshift({ x: k % COLS, y: Math.floor(k / COLS) });
        return path;
      }
      queue.push(n);
    }
  }
  return [];
}

/** The place whose tiles include a cell. */
export const placeAt = (c: Cell): Place | undefined => PLACES.find((p) => p.cells.some((q) => q.x === c.x && q.y === c.y));

/** The place a visitor standing on a cell is at: on one of its tiles, or right next to one. */
export function placeNear(c: Cell): Place | undefined {
  return placeAt(c) ?? PLACES.find((p) => p.cells.some((q) => Math.abs(q.x - c.x) + Math.abs(q.y - c.y) === 1));
}

/** Where to stand to use a place: its walkable tile or neighbour closest (by walk) to `from`. */
export function standFor(place: Place, from: Cell): { cell: Cell; path: Cell[] } | undefined {
  const spots = new Map<string, Cell>();
  for (const q of place.cells) {
    if (walkable(q)) spots.set(`${q.x},${q.y}`, q);
    for (const s of STEPS) {
      const n = { x: q.x + s.x, y: q.y + s.y };
      if (walkable(n)) spots.set(`${n.x},${n.y}`, n);
    }
  }
  let best: { cell: Cell; path: Cell[] } | undefined;
  for (const cell of spots.values()) {
    if (cell.x === from.x && cell.y === from.y) return { cell, path: [] };
    const path = findPath(from, cell);
    if (path.length > 0 && (!best || path.length < best.path.length)) best = { cell, path };
  }
  return best;
}

// ------------------------------------------------------------------ where the cast goes

export const SPOT = {
  /** Where an agent stands while the knight prices its swap. */
  gateFront: { x: 10, y: 6 },
  well: { x: 12, y: 2 },
  knight: { x: 12, y: 6 },
  shopDoor: { x: 3, y: 9 },
  /** Outside the lock-up, then the cell itself (only a blocked agent goes in). */
  lockupDoor: { x: 16, y: 12 },
  lockupCell: { x: 18, y: 12 },
  /** Just off the bottom of the map: visitors arrive up the road and leave down it. */
  roadIn: { x: 11, y: 13 },
  roadEnd: { x: 11, y: 12 },
  playerStart: { x: 11, y: 11 },
} as const;

/** Where each regular stands between trades. Anyone else comes up the road for a trade and leaves again. */
export const HOME: Record<string, Cell> = {
  steady: { x: 7, y: 10 },
  "steady-2": { x: 14, y: 10 },
  anon: { x: 9, y: 11 },
  mover: { x: 15, y: 11 },
};

const isCell = (c: Cell, x: number, y: number) => c.x === x && c.y === y;
/** The cast may also use the road off the map's bottom edge, and the way into the lock-up through its bars. */
export const castWalkable = (c: Cell) => walkable(c) || isCell(c, 11, 13) || isCell(c, 10, 13) || isCell(c, 17, 12) || isCell(c, 18, 12);
