import assert from "node:assert/strict";
import { test } from "node:test";

import { COLS, groundFrame, PIECES, ROWS, walkable } from "../src/play/village/map.ts";
import { groundLook, isThemeId, LIGHTS, pieceLook, recolour, THEMES, themeById } from "../src/play/village/themes.ts";

const FRAMES = 12 * 11;

test("every map draws every piece and ground tile with a frame that exists", () => {
  for (const t of THEMES) {
    for (const p of PIECES) {
      const l = pieceLook(t.id, p, p.x, p.y);
      assert.ok(Number.isInteger(l.frame) && l.frame >= 0 && l.frame < FRAMES, `${t.id}: ${p.sheet} ${p.frame} -> ${l.frame}`);
    }
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        const l = groundLook(t.id, groundFrame(x, y), x, y);
        assert.ok(l.frame >= 0 && l.frame < FRAMES, `${t.id} ground at ${x},${y}`);
      }
  }
});

test("a map only changes how the town looks: the keepers stay, and where you can walk is the same", () => {
  for (const t of THEMES)
    for (const p of PIECES.filter((q) => q.sheet === "dungeon")) assert.deepEqual(pieceLook(t.id, p, p.x, p.y), { sheet: "dungeon", frame: p.frame }, `${t.id} keeps ${p.frame}`);
  // walkable() reads the town's own pieces, never a theme: the server checks presence cells with it.
  assert.equal(walkable({ x: 18, y: 21 }), true);
  assert.equal(walkable({ x: 10, y: 11 }), false);
});

test("each map looks different: green trees, gold trees, pillars and tombstones", () => {
  const top = { sheet: "town" as const, frame: 3 };
  assert.equal(pieceLook("meadow", top, 0, 0).frame, 4);
  assert.equal(pieceLook("autumn", { sheet: "town", frame: 4 }, 0, 0).frame, 3);
  assert.deepEqual(pieceLook("crypt", top, 0, 0), { sheet: "dungeon", frame: 6 });
  assert.ok([64, 65].includes(pieceLook("crypt", { sheet: "town", frame: 28 }, 3, 4).frame));
  assert.equal(groundLook("crypt", 0, 5, 5).sheet, "dungeon");
  assert.equal(groundLook("crypt", 13, 5, 5).sheet, "dungeon", "the paths are stone floor");
  assert.deepEqual(groundLook("crypt", 97, 5, 5), { sheet: "town", frame: 97 }, "the courtyard keeps its flagstones");
  assert.equal(groundLook("autumn", 2, 1, 1).frame, 1);
  assert.equal(groundLook("snow", 2, 1, 1).frame, 1, "no flowers in the snow");
  assert.equal(new Set(THEMES.map((t) => t.id)).size, THEMES.length);
});

test("a palette recolours grass and leaves exactly, and leaves every other pixel alone", () => {
  const px = new Uint8ClampedArray([132, 198, 105, 255, 195, 75, 53, 255, 132, 198, 105, 0]);
  recolour(px, "snow", 16);
  assert.deepEqual([...px.slice(0, 4)], [236, 242, 248, 255], "grass is snow");
  assert.deepEqual([...px.slice(4, 8)], [195, 75, 53, 255], "a red roof stays red");
  assert.deepEqual([...px.slice(8, 12)], [132, 198, 105, 0], "a transparent pixel is untouched");
  const gold = recolour(new Uint8ClampedArray([132, 198, 105, 255]), "autumn", 16);
  assert.notDeepEqual([...gold.slice(0, 3)], [132, 198, 105]);
});

test("snow turns the paths' dirt pale, but not the same brown on houses, doors and trunks", () => {
  // A sheet 12 frames wide (192 px): one dirt pixel at the top-left of each frame in row 1 (frames 12 to 23).
  const width = 12 * 16;
  const px = new Uint8ClampedArray(width * 32 * 4);
  const at = (frame: number) => ((Math.floor(frame / 12) * 16 * width + (frame % 12) * 16) * 4);
  for (const f of [13, 15]) px.set([234, 165, 108, 255], at(f));
  recolour(px, "snow", width);
  assert.deepEqual([...px.slice(at(13), at(13) + 4)], [206, 184, 166, 255], "path frame 13 is snowy dirt");
  assert.deepEqual([...px.slice(at(15), at(15) + 4)], [234, 165, 108, 255], "tree trunk frame 15 keeps its brown");
});

test("a stored map id is checked, and an unknown one falls back to the meadow", () => {
  assert.equal(isThemeId("snow"), true);
  assert.equal(isThemeId("lava"), false);
  assert.equal(themeById("lava" as never).id, "meadow");
  for (const l of LIGHTS) assert.ok(l.x >= 0 && l.x < COLS && l.y >= 0 && l.y < ROWS);
});
