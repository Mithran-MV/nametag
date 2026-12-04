/**
 * The town (ADR-0009): a 36 × 24 grid of 16 px tiles from Kenney's Tiny Town and Tiny Dungeon packs (CC0).
 * Pure data and path finding, with no Phaser in it, so it is tested in node (web/test/village.test.ts).
 *
 * North to south: the pool house (a walled courtyard with the well, the pool), its wall and gate, the plaza
 * where the knight (the hook) stands, the street with the name-tag shop, the hall of records, the trading cart,
 * the notice board, the oracle's desk and the lock-up, then the road south past the bank and the signpost,
 * where a visitor arrives. A forest frames it all.
 */

export const COLS = 36;
export const ROWS = 24;
export const TILE = 16;

export type Sheet = "town" | "dungeon";
export type Cell = { x: number; y: number };
/** One tile drawn over the ground. `stack` draws it at another row's depth (a tree top over its trunk). */
export type Piece = { sheet: Sheet; frame: number; x: number; y: number; flipX?: boolean; stack?: number; solid?: boolean };

export type PlaceId = "gate" | "shop" | "demo" | "board" | "hall" | "lockup" | "oracle" | "bank" | "sign";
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
const k = (x: number, y: number) => `${x},${y}`;

// ------------------------------------------------------------------ the ground

const isPlaza = (x: number, y: number) => x >= 14 && x <= 21 && y >= 10 && y <= 11;
const isRoad = (x: number, y: number) => (x === 17 || x === 18) && y >= 12 && y < ROWS;
const isStreet = (x: number, y: number) => x >= 8 && x <= 27 && y >= 13 && y <= 14;
const isBankPath = (x: number, y: number) => x >= 13 && x <= 16 && y === 21;
/** The arch under the gate: dirt runs into it, so the plaza has no edge there. */
const isArch = (x: number, y: number) => (x === 17 || x === 18) && (y === 8 || y === 9);
const isDirt = (x: number, y: number) => isPlaza(x, y) || isRoad(x, y) || isStreet(x, y) || isBankPath(x, y) || isArch(x, y);
const isCourtyard = (x: number, y: number) => x >= 13 && x <= 22 && y >= 4 && y <= 6;

/** A cheap, stable hash of a cell, so the grass and the forest look hand-placed and the same on every visit. */
export function noise(x: number, y: number, salt = 0): number {
  let h = (x * 374761393 + y * 668265263 + salt * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The ground tile of a cell, from Tiny Town: grass, the dirt paths (a nine-slice picked by neighbours) or the courtyard floor. */
export function groundFrame(x: number, y: number): number {
  if (isCourtyard(x, y)) {
    const row = y === 4 ? 0 : 1;
    const col = x === 13 ? 0 : x === 22 ? 2 : 1;
    return [96, 97, 98, 108, 109, 110][row * 3 + col];
  }
  if (isDirt(x, y) && !isArch(x, y)) {
    // The road runs off the map's south edge, so it has no bottom edge there.
    const n = isDirt(x, y - 1);
    const s = y === ROWS - 1 || isDirt(x, y + 1);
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
export const GATE_TOP = { x: 17, y: 8, shut: [111, 112], open: [113, 114] } as const;

function wall(): Piece[] {
  const out: Piece[] = [];
  for (let x = 13; x <= 22; x++) {
    out.push(T(x === 13 ? 99 : x === 22 ? 101 : 100, x, 7));
    if (x === 17 || x === 18) continue;
    out.push(T(x === 14 || x === 21 ? 125 : 126, x, 8));
    out.push(T(126, x, 9));
  }
  out.push(T(GATE_TOP.shut[0], 17, 8, { solid: false }), T(GATE_TOP.shut[1], 18, 8, { solid: false }));
  out.push(T(123, 17, 9, { solid: false }), T(124, 18, 9, { solid: false }));
  return out;
}

/** A three-wide house: two rows of roof over a row of walls with the door in the middle. */
const house = (x: number, y: number, roof: number, walls: [number, number, number]): Piece[] => [
  ...[0, 1, 2].map((i) => T(roof + i, x + i, y)),
  ...[0, 1, 2].map((i) => T(roof + 12 + i, x + i, y + 1)),
  ...walls.map((f, i) => T(f, x + i, y + 2)),
];

/** Tiny Dungeon frames of the people who keep the places. */
export const KEEPER = { knight: 96, oracle: 84, clerk: 99, merchant: 98, archivist: 97, banker: 100 } as const;

const BUILT: Piece[] = [
  ...wall(),
  // inside the pool house: the well is the pool, the chest and barrels its stores
  T(92, 19, 5, { stack: 6 }),
  T(104, 19, 6),
  D(90, 15, 5),
  T(130, 21, 5),
  T(131, 14, 6),
  // the name-tag shop (red roof, wood), the hall of records (grey roof, stone), the bank (red roof, stone)
  ...house(9, 10, 52, [84, 85, 84]),
  ...house(24, 10, 48, [88, 89, 88]),
  ...house(12, 18, 52, [88, 89, 88]),
  // the keepers: the clerk by the shop, the archivist by the hall, the merchant at the cart, the banker by the bank
  D(KEEPER.clerk, 12, 12),
  D(KEEPER.archivist, 23, 12),
  D(KEEPER.merchant, 14, 12),
  D(KEEPER.banker, 15, 20),
  T(93, 16, 20, { solid: false }),
  // the trading cart (demo swaps), the notice board (the live feed) and the signpost where the road comes in
  T(57, 15, 12),
  T(83, 20, 12),
  T(83, 19, 21),
  // the oracle's desk (MCP): the table, then the oracle behind it
  D(72, 11, 15),
  D(KEEPER.oracle, 11, 16),
  D(115, 11, 15, { solid: false, stack: 16 }),
  // the lock-up: a stone back wall and bars over the cell
  D(57, 24, 15),
  D(58, 25, 15),
  D(59, 26, 15),
  D(76, 24, 16, { stack: 17 }),
  D(77, 25, 16, { stack: 17, solid: false }),
  D(78, 26, 16, { stack: 17 }),
  // the knight at the gate: the hook
  D(KEEPER.knight, 19, 10),
  // the town's own trees and bushes, placed by hand
  ...tallTree(4, 7, 4),
  ...tallTree(3, 9, 5),
  T(28, 11, 4),
  T(5, 8, 7),
  ...tallTree(4, 11, 7),
  T(27, 7, 9),
  T(29, 9, 8, { solid: false }),
  ...tallTree(3, 28, 4),
  ...tallTree(4, 26, 5),
  T(27, 24, 4),
  T(5, 27, 7),
  ...tallTree(3, 24, 7),
  T(28, 28, 9),
  T(17, 26, 8, { solid: false }),
  T(28, 7, 15),
  T(5, 8, 16),
  T(29, 14, 16, { solid: false }),
  T(5, 21, 16),
  T(27, 28, 15),
  T(17, 22, 16, { solid: false }),
];

// ------------------------------------------------------------------ places

export const PLACES: Place[] = [
  { id: "gate", name: "The gate", does: "Swap. The knight is the hook: he prices your swap by your name tag", cells: [...rect(17, 8, 18, 9), { x: 19, y: 10 }], label: { x: 18, y: 7.6 } },
  { id: "bank", name: "The bank", does: "Free test tokens, and a little Sepolia ETH for gas", cells: [...rect(12, 18, 14, 20), { x: 15, y: 20 }], label: { x: 13.5, y: 18.2 } },
  { id: "shop", name: "Name-tag shop", does: "Get a name tag: an ENS name and an ERC-8004 entry", cells: [...rect(9, 10, 11, 12), { x: 12, y: 12 }], label: { x: 10.5, y: 10.2 } },
  { id: "demo", name: "Trading cart", does: "Demo swaps, no wallet needed", cells: [{ x: 15, y: 12 }, { x: 14, y: 12 }], label: { x: 15, y: 12 } },
  { id: "board", name: "Notice board", does: "Live: every event the hook emits", cells: [{ x: 20, y: 12 }], label: { x: 20.5, y: 12 } },
  { id: "hall", name: "Hall of records", does: "Agents: the fleet and any name's record", cells: [...rect(24, 10, 26, 12), { x: 23, y: 12 }], label: { x: 25.5, y: 10.2 } },
  { id: "lockup", name: "Lock-up", does: "The blocked agent, and the swap it cannot make", cells: rect(24, 15, 26, 16), label: { x: 25.5, y: 15 } },
  { id: "oracle", name: "The oracle", does: "MCP: agents ask what they would pay", cells: rect(11, 15, 11, 16), label: { x: 11.5, y: 15 } },
  { id: "sign", name: "Signpost", does: "What this town is, and where its proof is", cells: [{ x: 19, y: 21 }], label: { x: 19.5, y: 21 } },
];

export const placeById = (id: PlaceId) => PLACES.find((p) => p.id === id)!;

// ------------------------------------------------------------------ where the cast goes

export const SPOT = {
  /** Where an agent stands while the knight prices its swap. */
  gateFront: { x: 17, y: 10 },
  well: { x: 19, y: 6 },
  knight: { x: 19, y: 10 },
  shopDoor: { x: 10, y: 13 },
  /** Outside the lock-up, then the cell itself (only a blocked agent goes in). */
  lockupDoor: { x: 23, y: 16 },
  lockupCell: { x: 25, y: 16 },
  /** The road's south end: visitors arrive up the road and leave down it. */
  roadIn: { x: 18, y: 23 },
  roadEnd: { x: 18, y: 16 },
  /** Where a visitor starts: on the road, by the signpost, the bank across from it. */
  playerStart: { x: 18, y: 21 },
} as const;

/** Where each regular stands between trades. Anyone else comes up the road for a trade and leaves again. */
export const HOME: Record<string, Cell> = {
  steady: { x: 14, y: 14 },
  "steady-2": { x: 21, y: 14 },
  anon: { x: 16, y: 15 },
  mover: { x: 22, y: 15 },
};
/** Spots for fleet agents the map has no home for (a clone grown after a block). */
export const SPARE: Cell[] = [
  { x: 13, y: 14 },
  { x: 23, y: 14 },
  { x: 20, y: 15 },
];

// ------------------------------------------------------------------ the forest

/** The town's own ground: inside it the trees are placed by hand, outside it the forest grows. */
const inTown = (x: number, y: number) => x >= 7 && x <= 28 && y >= 4 && y <= 16;

/** Trees, bushes and flowers on the land around the town, from the same stable noise, away from paths and places. */
function forest(): Piece[] {
  const taken = new Set<string>(BUILT.map((p) => k(p.x, p.y)));
  for (const p of PLACES) for (const c of p.cells) taken.add(k(c.x, c.y));
  const keepClear = (x: number, y: number) => {
    // paths and their edges, the spots the cast uses, and a little room around the visitor's start
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (isDirt(x + dx, y + dy)) return true;
    if (Math.abs(x - SPOT.playerStart.x) <= 2 && Math.abs(y - SPOT.playerStart.y) <= 1) return true;
    // the banker's corner and the signpost's side of the road stay open ground
    if (x >= 11 && x <= 16 && y >= 17 && y <= 22) return true;
    return taken.has(k(x, y));
  };
  const out: Piece[] = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (inTown(x, y) || keepClear(x, y)) continue;
      const edge = x <= 1 || x >= COLS - 2 || y <= 1;
      const r = noise(x, y, 7);
      const tree = edge ? 0.62 : 0.3;
      if (r < tree && y + 1 < ROWS && !inTown(x, y + 1) && !keepClear(x, y + 1)) {
        out.push(...tallTree(noise(x, y, 3) < 0.5 ? 3 : 4, x, y));
        taken.add(k(x, y)).add(k(x, y + 1));
      } else if (r < tree + 0.1) out.push(T(noise(x, y, 5) < 0.5 ? 27 : 28, x, y));
      else if (r < tree + 0.15) out.push(T(5, x, y));
      else if (r < tree + 0.19) out.push(T(17, x, y, { solid: false }));
      else if (r < tree + 0.21) out.push(T(29, x, y, { solid: false }));
      else continue;
      taken.add(k(x, y));
    }
  }
  return out;
}

export const PIECES: Piece[] = [...BUILT, ...forest()];

// ------------------------------------------------------------------ walking

const SOLID = new Set(PIECES.filter((p) => p.solid).map((p) => k(p.x, p.y)));
for (let x = 13; x <= 22; x++) for (const y of [7, 8, 9]) if (!isArch(x, y)) SOLID.add(k(x, y));
// the courtyard's battlements: its back row and both sides
for (let x = 13; x <= 22; x++) SOLID.add(k(x, 4));
for (const y of [5, 6]) SOLID.add(k(13, y)).add(k(22, y));
for (const c of [...rect(9, 10, 11, 12), ...rect(24, 10, 26, 12), ...rect(12, 18, 14, 20)]) SOLID.add(k(c.x, c.y));

export const inside = (c: Cell) => c.x >= 0 && c.y >= 0 && c.x < COLS && c.y < ROWS;
/** Whether the visitor can stand on a cell. The cell inside the lock-up is only for the agent the hook blocked. */
export const walkable = (c: Cell) => inside(c) && !SOLID.has(k(c.x, c.y)) && !(c.x === SPOT.lockupCell.x && c.y === SPOT.lockupCell.y);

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
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head];
    for (const s of STEPS) {
      const n = { x: c.x + s.x, y: c.y + s.y };
      if (!canWalk(n) || prev.has(key(n))) continue;
      prev.set(key(n), key(c));
      if (n.x === to.x && n.y === to.y) {
        const path: Cell[] = [];
        for (let q = key(n); q !== key(from); q = prev.get(q)!) path.unshift({ x: q % COLS, y: Math.floor(q / COLS) });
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
  return standBeside(place.cells, from);
}

/** The walkable cell on or next to any of `cells` that is the shortest walk from `from`. */
export function standBeside(cells: Cell[], from: Cell, onto = true): { cell: Cell; path: Cell[] } | undefined {
  const spots = new Map<string, Cell>();
  for (const q of cells) {
    // A place's own walkable tiles count as at it; a person's tile is theirs, so the visitor stops beside it.
    if (onto && walkable(q)) spots.set(k(q.x, q.y), q);
    for (const s of STEPS) {
      const n = { x: q.x + s.x, y: q.y + s.y };
      if (walkable(n)) spots.set(k(n.x, n.y), n);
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

const isCell = (c: Cell, p: Cell) => c.x === p.x && c.y === p.y;
const BARS = { x: SPOT.lockupCell.x - 1, y: SPOT.lockupCell.y };
/** The cast may also walk through the lock-up's bars into its cell, to take a blocked agent in. */
export const castWalkable = (c: Cell) => walkable(c) || isCell(c, BARS) || isCell(c, SPOT.lockupCell);
