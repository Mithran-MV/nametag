# ADR-0010: Maps for the town
Status: accepted on autopilot · Date: 2026-12-04 · Asked by: the founder ("there are different characters but why is there only one theme map")
Builds on: ADR-0009 (the game is the front door)

## Decision
The title screen offers a map as well as a character. There are five maps:

| Map | What changes |
|---|---|
| Meadow | Green trees by day. The default. |
| Autumn | Gold grass, orange trees, falling leaves. |
| Snow | Snow on the ground and the trees, still falling. |
| Night | A dark blue shade, warm lights at the doors and the gate, a lantern for the visitor, fireflies. |
| Crypt | Earth and stone floors; pillars and gravestones for trees; a dusk shade, pale lights and wisps. |

- **Every map is the same town.** The streets, places, keepers and walkable cells do not change. A map changes only:
  - which tiles stand where;
  - the palette of the Tiny Town sheet;
  - the light and the weather.
- **Quests, dialogue, the chain beats and the presence socket work the same in every map.** The server validates presence cells with `walkable`, which never reads a map.
- **Visitors on different maps share one town.** You see the others whichever map each of you picked: the town is small, and splitting it into rooms would empty it.
- **Picking a map on the title screen re-skins the live town behind it,** so the pick is its own preview. The pick is kept in localStorage (`nametag:map`). "Change character or map" in the menu brings the title back.
- **No new assets.** The maps use the two Kenney CC0 sheets already in the repo.
  - Autumn and snow recolour Tiny Town colour by colour, in a canvas copy made once (`recolour` in `web/src/play/village/themes.ts`, tested).
  - Night and the crypt lay a multiply-blended colour over the town, with additive lights.
  - Weather is Phaser particles. With reduced motion there is no weather and the lights do not flicker.

## Why
- The founder pointed out that six characters with one map felt wrong.
- Workverse, the reference for ADR-0009, has rooms.
- Separate layouts for each map would mean new places, paths and presence rooms, with every quest and keeper placed again, for a demo that gains nothing on chain from it. Re-skinning one layout gives each map its own look at a fraction of the risk.

## Considered
- **A theme tied to each character** (a ghost always gets the crypt). Dropped: it takes the choice away and makes six themes for six characters.
- **Separate maps with their own layouts and presence rooms.** Dropped for the reason above. If the town ever needs more space, a second layout can be added as a place you walk to, with its own room.
