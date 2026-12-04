import { noise, type Sheet } from "./map.ts";

/**
 * The maps a visitor can pick (ADR-0010). Every map is the same town: the same streets, places, keepers and
 * walkable cells, so quests, dialogue and other visitors work the same in all of them. A map changes only how
 * the town looks: which tiles stand where, the palette of the Tiny Town sheet, the light and the weather.
 * Pure, so node tests it; the scene applies it.
 */

export type ThemeId = "meadow" | "autumn" | "snow" | "night" | "crypt";
export type Look = { sheet: Sheet; frame: number };
export type Weather = "leaves" | "snow" | "fireflies" | "wisps";
type RGB = readonly [number, number, number];

export type Theme = {
  id: ThemeId;
  name: string;
  /** One line for the title screen. */
  line: string;
  /** A recoloured copy of the Tiny Town sheet this map draws with, if any. */
  palette?: "autumn" | "snow";
  /** A colour laid over the whole town with a multiply blend: night, or the crypt's dusk. */
  shade?: number;
  /** Warm lights at the doors, the gate and the visitor's own lantern. */
  lights?: boolean;
  weather?: Weather;
  /** The title screen's button art: a frame of a sheet, and a CSS filter when the map recolours it. */
  icon: Look & { filter?: string };
};

// Tiny Town frames: tall trees are a top over a bottom (autumn 3/15, green 4/16); small trees 27 (autumn) and
// 28 (green); 5 a bush, 17 sprouts, 29 mushrooms; grass 0, 1 (tufts), 2 (flowers); the dirt paths a nine-slice.
const GREEN: Record<number, number> = { 3: 4, 15: 16, 27: 28 };
const AUTUMN: Record<number, number> = { 4: 3, 16: 15, 28: 27, 5: 27 };
const PATH = new Set([12, 13, 14, 24, 25, 26, 36, 37, 38]);
const GRASS = new Set([0, 1, 2]);

export const THEMES: Theme[] = [
  { id: "meadow", name: "Meadow", line: "Green trees, a summer day.", icon: { sheet: "town", frame: 28 } },
  { id: "autumn", name: "Autumn", line: "Gold grass, falling leaves.", palette: "autumn", weather: "leaves", icon: { sheet: "town", frame: 27 } },
  { id: "snow", name: "Snow", line: "Fresh snow, still falling.", palette: "snow", weather: "snow", icon: { sheet: "town", frame: 28, filter: "saturate(0) brightness(1.45)" } },
  { id: "night", name: "Night", line: "Lit windows, fireflies.", shade: 0x2c3a6e, lights: true, weather: "fireflies", icon: { sheet: "town", frame: 28, filter: "brightness(0.55) saturate(0.7) hue-rotate(170deg)" } },
  { id: "crypt", name: "Crypt", line: "Tombstones, old stone, wisps.", shade: 0x8478b4, lights: true, weather: "wisps", icon: { sheet: "dungeon", frame: 65 } },
];

export const themeById = (id: ThemeId) => THEMES.find((t) => t.id === id) ?? THEMES[0];
export const isThemeId = (s: unknown): s is ThemeId => typeof s === "string" && THEMES.some((t) => t.id === s);

/** A town piece as this map draws it. Pieces from the dungeon sheet (the keepers, the lock-up) never change. */
export function pieceLook(theme: ThemeId, look: Look, x: number, y: number): Look {
  const f = look.frame;
  if (look.sheet !== "town") return { sheet: look.sheet, frame: f };
  switch (theme) {
    case "autumn":
      return { sheet: "town", frame: AUTUMN[f] ?? f };
    case "crypt":
      // Trees become stone pillars and tombstones; bushes, barrels; sprouts, rubble. Mushrooms stay.
      if (f === 3 || f === 4) return { sheet: "dungeon", frame: 6 };
      if (f === 15 || f === 16) return { sheet: "dungeon", frame: 18 };
      if (f === 27 || f === 28) return { sheet: "dungeon", frame: noise(x, y, 11) < 0.5 ? 64 : 65 };
      if (f === 5) return { sheet: "dungeon", frame: 82 };
      if (f === 17) return { sheet: "dungeon", frame: 24 };
      return { sheet: "town", frame: f };
    default:
      // Meadow, snow and night use the green trees (snow recolours them white).
      return { sheet: "town", frame: GREEN[f] ?? f };
  }
}

/** A ground tile as this map draws it, from the town's own ground frame. */
export function groundLook(theme: ThemeId, frame: number, x: number, y: number): Look {
  if (theme === "crypt") {
    if (GRASS.has(frame)) {
      const r = noise(x, y, 13);
      return { sheet: "dungeon", frame: r < 0.05 ? 24 : r < 0.12 ? 12 : r < 0.5 ? 1 : 0 };
    }
    if (PATH.has(frame)) {
      const r = noise(x, y, 17);
      return { sheet: "dungeon", frame: r < 0.6 ? 48 : r < 0.75 ? 49 : r < 0.9 ? 50 : 51 };
    }
    return { sheet: "town", frame };
  }
  // Autumn's flowers have gone over, and snow covers them.
  if ((theme === "autumn" || theme === "snow") && frame === 2) return { sheet: "town", frame: 1 };
  return { sheet: "town", frame };
}

// Tiny Town's palette is small and exact, so a map recolours it colour by colour. Grass and leaf colours change
// wherever they are (the ground, trees, bushes). The dirt colours change only inside the path tiles: houses,
// fences, doors and tree trunks use the same browns and keep them. Anything not listed keeps its colour.
type Recolour = { anywhere: Record<string, RGB>; paths?: Record<string, RGB> };
const RECOLOUR: Record<"autumn" | "snow", Recolour> = {
  autumn: {
    anywhere: {
      "132,198,105": [196, 186, 92],
      "139,216,125": [216, 204, 112],
      "101,165,86": [160, 146, 70],
      "71,159,74": [126, 132, 58],
    },
  },
  snow: {
    anywhere: {
      "132,198,105": [236, 242, 248],
      "139,216,125": [255, 255, 255],
      "101,165,86": [198, 214, 230],
      "71,159,74": [70, 118, 108],
    },
    paths: {
      "234,165,108": [206, 184, 166],
      "207,130,84": [172, 148, 132],
      "254,201,156": [228, 214, 202],
    },
  },
};

const SHEET_TILE = 16;

/**
 * Recolours a sheet's RGBA pixels in place for a map's palette. `width` is the sheet's width in pixels, so each
 * pixel's frame is known. Transparent pixels and unlisted colours are left alone.
 */
export function recolour(px: Uint8ClampedArray, palette: "autumn" | "snow", width: number): Uint8ClampedArray {
  const { anywhere, paths } = RECOLOUR[palette];
  const cols = Math.floor(width / SHEET_TILE);
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    const key = `${px[i]},${px[i + 1]},${px[i + 2]}`;
    let to = anywhere[key];
    if (!to && paths?.[key]) {
      const p = i / 4;
      const frame = Math.floor(Math.floor(p / width) / SHEET_TILE) * cols + Math.floor((p % width) / SHEET_TILE);
      if (PATH.has(frame)) to = paths[key];
    }
    if (!to) continue;
    px[i] = to[0];
    px[i + 1] = to[1];
    px[i + 2] = to[2];
  }
  return px;
}

/** Where the lights stand at night and in the crypt: the doors, the gate, the cart, the board, the sign, the oracle, the lock-up. */
export const LIGHTS: { x: number; y: number; r: number }[] = [
  { x: 10, y: 12, r: 2.4 },
  { x: 25, y: 12, r: 2.4 },
  { x: 13, y: 20, r: 2.4 },
  { x: 17.5, y: 9, r: 3 },
  { x: 15, y: 12, r: 1.8 },
  { x: 20, y: 12, r: 1.6 },
  { x: 19, y: 21, r: 1.6 },
  { x: 11, y: 15.5, r: 2 },
  { x: 25, y: 16, r: 2 },
  { x: 19, y: 5.5, r: 2.2 },
];
