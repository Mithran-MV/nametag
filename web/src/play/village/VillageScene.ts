import * as Phaser from "phaser";

import type { Tier } from "../../api.ts";
import { COLS, GATE_TOP, PIECES, ROWS, SPOT, TILE, castWalkable, findPath, groundFrame, inside, placeAt, placeById, placeNear, standBeside, standFor, walkable, type Cell, type Piece, type PlaceId, type Sheet } from "./map.ts";
import type { Overlay, Tone } from "./overlay.ts";
import { FRAME, lpEarned, stampOf, type Beat, type Who } from "./story.ts";
import { groundLook, LIGHTS, pieceLook, recolour, themeById, type Theme, type ThemeId, type Weather } from "./themes.ts";

/**
 * The village, drawn with Phaser 4. It holds no data of its own: React hands it the cast and one beat per
 * feed row, and it opens nothing itself, it tells React which place the visitor reached.
 */
export type Hooks = {
  overlay: Overlay;
  /** The HTML layer over the canvas that holds the name tags, bubbles and labels: the scene moves it with the camera. */
  layer: HTMLElement;
  /** What the visitor now stands next to: a place or a townsperson, or null. */
  onNear: (t: Target | null) => void;
  /** The visitor walked into a place or up to someone, or pressed E beside them: React opens the conversation. */
  onOpen: (t: Target) => void;
  /** A beat starts playing, or was skipped in a burst: React adds its line to the log either way. */
  onBeat: (b: Beat, skipped?: boolean) => void;
  /** Every queued beat has played. */
  onIdle: () => void;
  /** prefers-reduced-motion: the cast then moves without walking and no coins fly. */
  reduced: () => boolean;
  /** The visitor's character steps onto a cell: the presence socket tells the other visitors. */
  onMove?: (c: Cell) => void;
};

export type Dir = "up" | "down" | "left" | "right";
/** Something the visitor can talk to: a place's keeper, or one of the townspeople. */
export type Target = { kind: "place"; id: PlaceId } | { kind: "who"; who: Who };
export const targetKey = (t: Target | null) => (!t ? "" : t.kind === "place" ? `place:${t.id}` : `who:${t.who.key}`);
const DIRS: Record<Dir, Cell> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

type Actor = { who: Who; sprite: Phaser.GameObjects.Sprite; cell: Cell; home?: Cell; tier?: Tier };
/** Another visitor in town right now, from the presence socket. They are people, not chain events: nobody talks to them. */
type Peer = { sprite: Phaser.GameObjects.Sprite; cell: Cell };

const PLAYER_STEP = 150;
const CAST_STEP = 190;
/** The most beats waiting at once. Older ones are dropped, so a burst of events never queues minutes of walking. */
const QUEUE_MAX = 6;
const COINS: Record<Tier, number> = { ANON: 4, PROBATION: 3, VERIFIED: 2, TRUSTED: 1, BLOCKED: 0 };

const px = (c: number) => c * TILE + TILE / 2;
/** The gate's arch spans two tiles; its opening is the line between them. Its top row holds the gate, its bottom row the way through. */
const ARCH_X = GATE_TOP.x * TILE + TILE;
const ARCH_TOP = GATE_TOP.y;
const ARCH_ROW = GATE_TOP.y + 1;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Characters draw over anything on their row, and under anything on the rows in front of them. */
const depthOf = (row: number, layer: number) => row * 10 + layer;
/** Over the whole town: a map's shade, then its lights, then its weather. */
const DEPTH = { shade: 1000, light: 1001, weather: 1100 } as const;
/** The dungeon sheet's tiles follow the town's in the ground layer's tile ids. */
const DUNGEON_GID = 12 * 11;
const LIGHT_PX = 64;


export class VillageScene extends Phaser.Scene {
  private hooks!: Hooks;
  private actors = new Map<string, Actor>();
  private peers = new Map<string, Peer>();
  private player!: Actor;
  private gate: Phaser.GameObjects.Image[] = [];
  private gateOpen = false;
  /** Everything standing on the ground, with the piece it was drawn from, so a map can re-skin it in place. */
  private pieces: { piece: Piece; img: Phaser.GameObjects.Image }[] = [];
  private ground?: Phaser.Tilemaps.Tilemap;
  private themeId: ThemeId = "meadow";
  /** The map's shade, lights and weather, cleared when the map changes. */
  private fx: Phaser.GameObjects.GameObject[] = [];
  private lamp?: Phaser.GameObjects.Image;
  private knight?: Phaser.GameObjects.Image;
  private held: Dir | null = null;
  /** The last direction pressed: a tap shorter than a frame still takes one step. */
  private tap: Dir | null = null;
  private route: Cell[] = [];
  private openOnArrival: Target | null = null;
  private moving = false;
  private near: Target | null = null;
  /** When the cast last moved past the standing visitor: who is beside them is checked a few times a second. */
  private nextLook = 0;
  private queue: Beat[] = [];
  private playing = false;
  /** The visitor's own swap is playing: their character is the one walking, so input waits. */
  private youBusy = false;
  /** A panel is open over the village: beats wait, so none plays unseen. */
  private paused = false;
  private dpr = 1;
  /** Where the HTML layer was last put: the camera's top-left in world pixels, and CSS pixels per world pixel. */
  private view = { x: NaN, y: NaN, s: NaN };

  constructor() {
    super("village");
  }

  private onReady?: (s: VillageScene) => void;

  init(data: Hooks & { onReady?: (s: VillageScene) => void; theme?: ThemeId }) {
    this.hooks = data;
    this.onReady = data.onReady;
    if (data.theme) this.themeId = data.theme;
  }

  preload() {
    const f16 = { frameWidth: 16, frameHeight: 16 };
    this.load.spritesheet("town", "/assets/kenney/tiny-town/tilemap_packed.png", f16);
    this.load.spritesheet("dungeon", "/assets/kenney/tiny-dungeon/tilemap_packed.png", f16);
  }

  create() {
    // The ground is one tilemap layer; everything standing on it is a sprite sorted by row. The map (ADR-0010)
    // decides which tiles and palette both use, so the town is drawn by applyTheme.
    for (const p of PIECES) {
      const img = this.add
        .image(px(p.x), px(p.y), p.sheet, p.frame)
        .setFlipX(Boolean(p.flipX))
        .setDepth(p.stack !== undefined ? depthOf(p.stack, 7) : depthOf(p.y, 5));
      this.pieces.push({ piece: p, img });
      if (p.sheet === "town" && p.y === GATE_TOP.y && (p.frame === GATE_TOP.shut[0] || p.frame === GATE_TOP.shut[1])) this.gate.push(img);
      if (p.sheet === "dungeon" && p.frame === FRAME.knight) this.knight = img;
    }
    this.player = this.spawn({ key: "you", role: "you", label: "You", name: null, frame: FRAME.you }, SPOT.playerStart);
    this.makeFxTextures();
    this.applyTheme();
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointer(p));
    // The camera follows the visitor and stops at the edge of the map.
    const cam = this.cameras.main;
    cam.setBounds(0, 0, COLS * TILE, ROWS * TILE);
    cam.setRoundPixels(true);
    cam.startFollow(this.player.sprite, true, 0.14, 0.14);
    // The HTML layer moves after the camera has, so tags and labels never trail the sprites by a frame.
    this.game.events.on("postrender", this.syncLayer);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off("postrender", this.syncLayer);
      this.hooks.overlay.clear();
    });
    this.onReady?.(this);
  }

  /**
   * Fits the canvas to the host. The canvas holds device pixels; the camera shows about 16 tiles across the
   * shorter side, between 32 and 48 CSS pixels a tile, at a whole number of device pixels per art pixel so the
   * art stays sharp, and never less than fills the screen.
   */
  fit(cssWidth: number, cssHeight: number, dpr: number) {
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    this.dpr = dpr;
    this.scale.setZoom(1 / dpr);
    this.scale.resize(w, h);
    const cssTile = Math.min(48, Math.max(32, Math.min(cssWidth, cssHeight) / 16));
    const fill = Math.max(w / (COLS * TILE), h / (ROWS * TILE));
    this.cameras.main.setZoom(Math.max(1, Math.round((cssTile * dpr) / TILE), Math.ceil(fill)));
  }

  private syncLayer = () => {
    const cam = this.cameras.main;
    const s = cam.zoom / this.dpr;
    const { x, y } = cam.worldView;
    if (x === this.view.x && y === this.view.y && s === this.view.s) return;
    const el = this.hooks.layer;
    if (s !== this.view.s) {
      el.style.width = `${COLS * TILE * s}px`;
      el.style.height = `${ROWS * TILE * s}px`;
    }
    el.style.transform = `translate3d(${-x * s}px, ${-y * s}px, 0)`;
    this.view = { x, y, s };
  };

  /** The visitor's own character, as picked on the title screen. */
  setLook(frame: number) {
    this.player.who = { ...this.player.who, frame };
    this.player.sprite.setFrame(frame);
  }

  // ---------------------------------------------------------------- the visitor's own character

  setHeld(d: Dir | null) {
    this.held = d;
    if (d) {
      this.tap = d;
      this.route = [];
      this.openOnArrival = null;
    }
  }

  /** Walks the visitor to a place and opens it when they arrive. */
  goTo(id: PlaceId) {
    if (this.youBusy) return;
    const s = standFor(placeById(id), this.player.cell);
    if (!s) return;
    this.route = s.path;
    this.openOnArrival = { kind: "place", id };
    if (s.path.length === 0 && !this.moving) this.arrive();
  }

  /** Walks the visitor up to one of the townspeople and talks to them when they arrive. */
  private goToWho(a: Actor) {
    const s = standBeside([a.cell], this.player.cell, false);
    if (!s) return;
    this.route = s.path;
    this.openOnArrival = { kind: "who", who: a.who };
    if (s.path.length === 0 && !this.moving) this.arrive();
  }

  /** Enter, E or Space: talks to whoever the visitor stands next to. */
  use() {
    if (this.near && !this.paused) this.hooks.onOpen(this.near);
  }

  /** Stops wherever the visitor was walking to, so a walk started before a panel opened cannot open another. */
  halt() {
    this.held = null;
    this.tap = null;
    this.route = [];
    this.openOnArrival = null;
  }

  setYou(label: string, tier?: Tier) {
    // The label lives on the character, so a tier change after the visitor's own swap keeps their name.
    this.player.who = { ...this.player.who, label };
    if (tier) this.player.tier = tier;
    this.hooks.overlay.tag("you", label, this.player.tier);
  }

  private onPointer(p: Phaser.Input.Pointer) {
    if (this.youBusy) return;
    const c = { x: Math.floor(p.worldX / TILE), y: Math.floor(p.worldY / TILE) };
    if (!inside(c)) return;
    const place = placeAt(c);
    if (place) return this.goTo(place.id);
    const someone = this.someoneAt(c);
    if (someone) return this.goToWho(someone);
    this.openOnArrival = null;
    this.route = findPath(this.player.cell, c);
  }

  update() {
    this.lamp?.setPosition(this.player.sprite.x, this.player.sprite.y);
    for (const a of this.actors.values()) {
      const shown = a.sprite.visible && a.sprite.alpha > 0.4;
      this.hooks.overlay.move(a.who.key, Math.round(a.sprite.x), Math.round(a.sprite.y - 9), shown);
    }
    for (const [id, p] of this.peers) this.hooks.overlay.move(`peer:${id}`, Math.round(p.sprite.x), Math.round(p.sprite.y - 9), p.sprite.alpha > 0.4);
    if (this.moving || this.youBusy) return;
    // The cast walks past a visitor who stands still: who is beside them changes without them moving.
    if (this.time.now >= this.nextLook) {
      this.nextLook = this.time.now + 250;
      this.look();
    }
    let next = this.route.shift();
    const dir = this.held ?? this.tap;
    if (!next && dir) {
      this.tap = null;
      const d = DIRS[dir];
      const n = { x: this.player.cell.x + d.x, y: this.player.cell.y + d.y };
      if (walkable(n)) next = n;
      else if (d.x !== 0) this.player.sprite.setFlipX(d.x < 0);
    }
    if (!next) return;
    this.moving = true;
    void this.step(this.player, next, PLAYER_STEP, true).then(() => {
      this.moving = false;
      this.arrive();
    });
  }

  /** A townsperson standing at a cell, if any: the regulars and passing visitors, never the visitor's own character. */
  private someoneAt(c: Cell): Actor | undefined {
    for (const a of this.actors.values()) if (a.who.key !== "you" && a.sprite.visible && a.sprite.alpha > 0.4 && a.cell.x === c.x && a.cell.y === c.y) return a;
    return undefined;
  }

  /** The place beside the visitor wins; otherwise the nearest townsperson one step away, diagonals included. */
  private targetNear(): Target | null {
    const place = placeNear(this.player.cell);
    if (place) return { kind: "place", id: place.id };
    const { x, y } = this.player.cell;
    for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]]) {
      const a = this.someoneAt({ x: x + dx, y: y + dy });
      if (a) return { kind: "who", who: a.who };
    }
    return null;
  }

  private look() {
    const t = this.targetNear();
    if (targetKey(t) !== targetKey(this.near)) {
      this.near = t;
      this.hooks.onNear(t);
    }
    return t;
  }

  private arrive() {
    const at = this.look();
    if (this.route.length === 0 && this.openOnArrival) {
      const want = this.openOnArrival;
      this.openOnArrival = null;
      // Someone walked off while the visitor was on the way: talk to them only if they are still beside the visitor.
      const reached = want.kind === "place" ? targetKey(at) === targetKey(want) : this.isBeside(want.who.key);
      if (reached && !this.paused) this.hooks.onOpen(want);
    }
  }

  private isBeside(key: string): boolean {
    const a = this.actors.get(key);
    return Boolean(a && Math.abs(a.cell.x - this.player.cell.x) <= 1 && Math.abs(a.cell.y - this.player.cell.y) <= 1);
  }

  // ---------------------------------------------------------------- the cast

  /** The regulars, at their spots: the fleet, the trader with no name and the informed-flow script. */
  cast(list: { who: Who; home: Cell; tier?: Tier }[]) {
    for (const { who, home, tier } of list) {
      const a = this.actors.get(who.key) ?? this.spawn(who, home);
      a.home = home;
      a.tier = tier;
      this.hooks.overlay.tag(who.key, who.label, tier);
    }
  }

  pause(paused: boolean) {
    this.paused = paused;
  }

  /** Queues beats to play one after another. In a burst the oldest are skipped, but never the visitor's own,
   * and a skipped beat still reaches the log. */
  play(beats: Beat[]) {
    this.queue.push(...beats);
    while (this.queue.length > QUEUE_MAX) {
      const i = this.queue.findIndex((b) => b.who.key !== "you");
      if (i < 0) break;
      const [skipped] = this.queue.splice(i, 1);
      this.hooks.onBeat(skipped, true);
    }
    void this.run();
  }

  private spawn(who: Who, at: Cell): Actor {
    const sprite = this.add.sprite(px(at.x), px(at.y), "dungeon", who.frame).setDepth(depthOf(at.y, 6));
    const a: Actor = { who, sprite, cell: { ...at } };
    this.actors.set(who.key, a);
    this.hooks.overlay.tag(who.key, who.label, a.tier);
    return a;
  }

  private async run() {
    if (this.playing) return;
    this.playing = true;
    try {
      while (this.queue.length > 0) {
        while (this.paused) await this.wait(200);
        const b = this.queue.shift();
        if (!b) break;
        this.hooks.onBeat(b);
        try {
          await this.perform(b);
        } catch (e) {
          // One beat that fails to draw must not stop the ones after it; its line is already in the log.
          console.error("village: a beat failed to play", e);
        }
        await this.wait(this.hooks.reduced() ? 400 : 700);
      }
    } finally {
      this.playing = false;
      this.hooks.onIdle();
    }
  }

  private async perform(b: Beat) {
    const isYou = b.who.key === "you";
    let a = this.actors.get(b.who.key);
    const visitor = !a;
    // A visitor comes up the road for its event and leaves the same way.
    if (!a) a = this.spawn(b.who, SPOT.roadIn);
    if (isYou) {
      this.youBusy = true;
      this.route = [];
      this.openOnArrival = null;
      while (this.moving) await this.wait(50);
    }
    try {
      if (b.kind === "swap") await this.swap(a, b);
      else if (b.kind === "blocked") await this.blocked(a, isYou);
      else if (b.kind === "enrolled") await this.enrolled(a, b, visitor);
      else {
        if (visitor) await this.walk(a, SPOT.roadEnd);
        this.say(a, b.kind === "graded" ? `${b.toxic ? "Toxic" : "Clean"} trade · score ${b.score}` : "Unenrolled: no tier", b.kind === "graded" && !b.toxic ? "good" : "bad");
        await this.wait(1500);
      }
    } finally {
      if (visitor) await this.leave(a);
      else if (!isYou && a.home) await this.walk(a, a.home);
      if (isYou) {
        this.youBusy = false;
        this.arrive();
      }
    }
  }

  private async swap(a: Actor, b: Extract<Beat, { kind: "swap" }>) {
    await this.toGate(a);
    this.nod();
    this.stamp(stampOf(b), `tier-${b.tier.toLowerCase()}` as Tone);
    this.setTier(a, b.tier);
    await this.wait(700);
    this.setGate(true);
    this.coins(COINS[b.tier]);
    // through the arch, to the pool, and back out
    await this.glide(a, ARCH_X, px(ARCH_ROW), CAST_STEP);
    a.sprite.setDepth(depthOf(ARCH_TOP, 4));
    this.fade(a, 0);
    await this.glide(a, ARCH_X, px(ARCH_TOP), CAST_STEP);
    this.hooks.overlay.bubble(px(SPOT.well.x), px(SPOT.well.y) - 12, `+${lpEarned(b)} to LPs`, "lp", 2400);
    await this.wait(1100);
    this.fade(a, 1);
    await this.glide(a, ARCH_X, px(ARCH_ROW), CAST_STEP);
    a.sprite.setDepth(depthOf(SPOT.gateFront.y, 6));
    await this.glide(a, ARCH_X, px(SPOT.gateFront.y), CAST_STEP);
    this.setGate(false);
  }

  private async blocked(a: Actor, isYou: boolean) {
    await this.toGate(a);
    this.nod();
    this.stamp("Blocked · swaps revert", "tier-blocked");
    this.setTier(a, "BLOCKED");
    await this.wait(1400);
    if (isYou) return;
    // The knight sends it to the lock-up, which becomes its spot.
    await this.walk(a, SPOT.lockupCell);
    a.home = { ...SPOT.lockupCell };
  }

  /** Up the street to the gate, then into line with the arch's middle, facing the knight. */
  private async toGate(a: Actor) {
    await this.walk(a, SPOT.gateFront);
    await this.glide(a, ARCH_X, px(SPOT.gateFront.y), 120);
    this.face(a, 1);
  }

  private async enrolled(a: Actor, b: Extract<Beat, { kind: "enrolled" }>, visitor: boolean) {
    if (visitor) {
      a.sprite.setAlpha(0);
      this.place(a, SPOT.shopDoor);
      this.fade(a, 1);
    } else await this.walk(a, SPOT.shopDoor);
    this.say(a, `Name tag: ${b.who.name ?? ""}`, "good");
    await this.wait(1700);
  }

  private async leave(a: Actor) {
    await this.walk(a, SPOT.roadIn);
    this.fade(a, 0);
    await this.wait(250);
    a.sprite.destroy();
    this.actors.delete(a.who.key);
    this.hooks.overlay.remove(a.who.key);
  }

  // ---------------------------------------------------------------- other visitors (presence)

  /** Where the visitor's own character stands, for the hello the presence socket sends. */
  playerCell(): Cell {
    return { ...this.player.cell };
  }

  /** Another visitor arrives, or changes character. */
  addPeer(id: string, look: number, c: Cell) {
    const known = this.peers.get(id);
    if (known) {
      known.sprite.setFrame(look);
      return this.movePeer(id, c);
    }
    const sprite = this.add.sprite(px(c.x), px(c.y), "dungeon", look).setDepth(depthOf(c.y, 6)).setAlpha(0);
    this.peers.set(id, { sprite, cell: { ...c } });
    this.hooks.overlay.tag(`peer:${id}`, "visitor");
    if (this.hooks.reduced()) sprite.setAlpha(1);
    else this.tweens.add({ targets: sprite, alpha: 1, duration: 300 });
  }

  movePeer(id: string, c: Cell) {
    const p = this.peers.get(id);
    if (!p) return;
    const steps = Math.abs(c.x - p.cell.x) + Math.abs(c.y - p.cell.y);
    if (c.x !== p.cell.x) p.sprite.setFlipX(c.x < p.cell.x);
    p.cell = { ...c };
    p.sprite.setDepth(depthOf(c.y, 6));
    this.tweens.killTweensOf(p.sprite);
    // One step walks; a jump (a page that was hidden, a reconnect) is a short glide, never a long walk.
    if (this.hooks.reduced() || steps > 6) p.sprite.setPosition(px(c.x), px(c.y)).setAlpha(1);
    else this.tweens.add({ targets: p.sprite, x: px(c.x), y: px(c.y), alpha: 1, duration: Math.min(450, PLAYER_STEP * steps) });
  }

  removePeer(id: string) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    this.hooks.overlay.remove(`peer:${id}`);
    this.tweens.killTweensOf(p.sprite);
    if (this.hooks.reduced()) return void p.sprite.destroy();
    this.tweens.add({ targets: p.sprite, alpha: 0, duration: 250, onComplete: () => p.sprite.destroy() });
  }

  clearPeers() {
    for (const id of [...this.peers.keys()]) this.removePeer(id);
  }

  /** An emote over the visitor's own character ("you") or another visitor's. */
  emote(id: string, text: string) {
    const s = id === "you" ? this.player.sprite : this.peers.get(id)?.sprite;
    if (s) this.hooks.overlay.bubble(s.x, s.y - 20, text, "emote", 2200);
  }

  // ---------------------------------------------------------------- moving and effects

  private async walk(a: Actor, to: Cell) {
    const path = findPath(a.cell, to, castWalkable);
    for (const c of path) await this.step(a, c, CAST_STEP);
  }

  private async step(a: Actor, c: Cell, ms: number, user = false) {
    a.sprite.setDepth(depthOf(Math.max(c.y, a.cell.y), 6));
    a.cell = { ...c };
    if (a === this.player) this.hooks.onMove?.(a.cell);
    await this.glide(a, px(c.x), px(c.y), ms, user);
    a.sprite.setDepth(depthOf(c.y, 6));
  }

  /** Moves a character to a point in world pixels with a small hop. Its cell stays as it is. */
  private glide(a: Actor, x: number, y: number, ms: number, user = false): Promise<void> {
    const from = { x: a.sprite.x, y: a.sprite.y };
    if (Math.abs(x - from.x) > 0.5) a.sprite.setFlipX(x < from.x);
    const reduced = this.hooks.reduced();
    // The visitor's own steps always move (they asked for them); the cast's only when motion is welcome.
    if (reduced && !user) {
      a.sprite.setPosition(x, y);
      return Promise.resolve();
    }
    return new Promise((done) => {
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: ms,
        onUpdate: (tw) => {
          const t = tw.getValue() ?? 0;
          const hop = reduced ? 0 : Math.sin(t * Math.PI) * 1.5;
          a.sprite.setPosition(lerp(from.x, x, t), lerp(from.y, y, t) - hop);
        },
        onComplete: () => {
          a.sprite.setPosition(x, y);
          done();
        },
      });
    });
  }

  private place(a: Actor, c: Cell) {
    a.cell = { ...c };
    a.sprite.setPosition(px(c.x), px(c.y)).setDepth(depthOf(c.y, 6));
  }

  private face(a: Actor, toward: number) {
    a.sprite.setFlipX(toward < 0);
  }

  private fade(a: Actor, alpha: number) {
    if (this.hooks.reduced()) a.sprite.setAlpha(alpha);
    else this.tweens.add({ targets: a.sprite, alpha, duration: 220 });
  }

  private setTier(a: Actor, tier: Tier) {
    // A block is permanent (SPEC §2): a later swap from the same account, priced as a stranger, keeps the tag.
    if (a.tier === "BLOCKED" && tier !== "BLOCKED") return;
    a.tier = tier;
    this.hooks.overlay.tag(a.who.key, a.who.label, tier);
  }

  private say(a: Actor, text: string, tone: Tone) {
    this.hooks.overlay.bubble(a.sprite.x, a.sprite.y - 20, text, tone);
  }

  /** The knight's stamp, over his head. */
  private stamp(text: string, tone: Tone) {
    this.hooks.overlay.bubble(px(SPOT.knight.x), px(SPOT.knight.y) - 11, text, tone, 3000, true);
  }

  // ------------------------------------------------------------------ maps (ADR-0010)

  /** Shows the town as another map: the same cells and people, other tiles, light and weather. */
  setTheme(id: ThemeId) {
    if (id === this.themeId) return;
    this.themeId = id;
    this.applyTheme();
  }

  /** The visitor's reduced-motion setting changed: draw the light and weather again, still or moving. */
  motionChanged() {
    this.drawFx(themeById(this.themeId));
  }

  /** The Tiny Town sheet this map draws with: the original, or a copy recoloured once, colour by colour. */
  private townKey(theme: Theme): string {
    if (!theme.palette) return "town";
    const key = `town-${theme.palette}`;
    if (this.textures.exists(key)) return key;
    const src = this.textures.get("town").getSourceImage() as HTMLImageElement;
    const tex = this.textures.createCanvas(key, src.width, src.height);
    if (!tex) return "town";
    const ctx = tex.getContext();
    ctx.drawImage(src, 0, 0);
    const pixels = ctx.getImageData(0, 0, src.width, src.height);
    recolour(pixels.data, theme.palette, src.width);
    ctx.putImageData(pixels, 0, 0);
    tex.refresh();
    this.textures.addSpriteSheet(key, tex, { frameWidth: TILE, frameHeight: TILE });
    return key;
  }

  private applyTheme() {
    const theme = themeById(this.themeId);
    const town = this.townKey(theme);
    const keyOf = (sheet: Sheet) => (sheet === "town" ? town : "dungeon");

    // The ground: one layer over both sheets, the dungeon's tile ids after the town's.
    this.ground?.destroy();
    const data = Array.from({ length: ROWS }, (_, y) =>
      Array.from({ length: COLS }, (_, x) => {
        const l = groundLook(theme.id, groundFrame(x, y), x, y);
        return l.sheet === "town" ? l.frame : DUNGEON_GID + l.frame;
      }),
    );
    const map = this.make.tilemap({ data, tileWidth: TILE, tileHeight: TILE });
    const sets = [map.addTilesetImage("town", town, TILE, TILE, 0, 0, 0), map.addTilesetImage("dungeon", "dungeon", TILE, TILE, 0, 0, DUNGEON_GID)].filter(
      (t): t is Phaser.Tilemaps.Tileset => t !== null,
    );
    map.createLayer(0, sets, 0, 0)?.setDepth(0);
    this.ground = map;

    for (const { piece, img } of this.pieces) {
      const l = pieceLook(theme.id, piece, piece.x, piece.y);
      img.setTexture(keyOf(l.sheet), l.frame);
    }
    // A re-skin draws the gate shut; if an agent is passing through it, keep it open.
    this.setGate(this.gateOpen);
    this.cameras.main.setBackgroundColor(theme.id === "crypt" ? "#3b2a2a" : theme.id === "snow" ? "#e4ecf4" : "#3e8948");
    this.drawFx(theme);
  }

  /** Small textures for the maps' light and weather, drawn once. */
  private makeFxTextures() {
    if (!this.textures.exists("fx-light")) {
      const t = this.textures.createCanvas("fx-light", LIGHT_PX, LIGHT_PX);
      if (t) {
        const c = t.getContext();
        const r = LIGHT_PX / 2;
        const g = c.createRadialGradient(r, r, 0, r, r, r);
        g.addColorStop(0, "rgba(255,255,255,1)");
        g.addColorStop(0.35, "rgba(255,255,255,0.55)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(0, 0, LIGHT_PX, LIGHT_PX);
        t.refresh();
      }
    }
    const dot = (key: string, w: number, h: number) => {
      if (this.textures.exists(key)) return;
      const g = this.add.graphics();
      g.fillStyle(0xffffff, 1).fillRect(0, 0, w, h);
      g.generateTexture(key, w, h);
      g.destroy();
    };
    dot("fx-dot", 2, 2);
    dot("fx-leaf", 3, 2);
  }

  private drawFx(theme: Theme) {
    for (const o of this.fx) o.destroy();
    this.fx = [];
    this.lamp = undefined;
    const W = COLS * TILE;
    const H = ROWS * TILE;
    const still = this.hooks.reduced();
    if (theme.shade !== undefined) this.fx.push(this.add.rectangle(0, 0, W, H, theme.shade).setOrigin(0).setDepth(DEPTH.shade).setBlendMode(Phaser.BlendModes.MULTIPLY));
    if (theme.lights) {
      const tint = theme.id === "crypt" ? 0x9cffd0 : 0xffc27a;
      for (const l of LIGHTS) {
        const light = this.add
          .image(l.x * TILE + TILE / 2, l.y * TILE + TILE / 2, "fx-light")
          .setScale((l.r * TILE * 2) / LIGHT_PX)
          .setTint(tint)
          .setAlpha(0.75)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(DEPTH.light);
        // A slow flicker, out of step from one light to the next.
        if (!still) this.tweens.add({ targets: light, alpha: 0.55, duration: 900 + ((l.x * 97 + l.y * 31) % 700), yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        this.fx.push(light);
      }
      // The visitor carries a lantern, so they can always find themselves.
      this.lamp = this.add
        .image(this.player.sprite.x, this.player.sprite.y, "fx-light")
        .setScale((2.6 * TILE * 2) / LIGHT_PX)
        .setTint(tint)
        .setAlpha(0.6)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(DEPTH.light);
      this.fx.push(this.lamp);
    }
    if (theme.weather && !still) this.fx.push(this.weather(theme.weather, W, H));
  }

  /** The map's weather over the whole town, already falling when the map appears. */
  private weather(kind: Weather, W: number, H: number): Phaser.GameObjects.Particles.ParticleEmitter {
    const pulse = { onUpdate: (_p: unknown, _k: string, t: number) => Math.sin(t * Math.PI) };
    const configs: Record<Weather, [string, Phaser.Types.GameObjects.Particles.ParticleEmitterConfig]> = {
      snow: ["fx-dot", { x: { min: -20, max: W }, y: -4, lifespan: 16_000, speedY: { min: 14, max: 30 }, speedX: { min: -4, max: 8 }, scale: { min: 0.5, max: 1 }, alpha: { min: 0.65, max: 1 }, frequency: 60 }],
      leaves: [
        "fx-leaf",
        { x: { min: -60, max: W }, y: -4, lifespan: 16_000, speedY: { min: 12, max: 22 }, speedX: { min: 6, max: 18 }, rotate: { min: 0, max: 360 }, tint: [0xe0862a, 0xc4552a, 0xf0b440], frequency: 320 },
      ],
      fireflies: ["fx-dot", { x: { min: 0, max: W }, y: { min: 0, max: H }, lifespan: { min: 2500, max: 4500 }, speed: { min: 2, max: 8 }, angle: { min: 0, max: 360 }, tint: 0xd8ff7a, alpha: pulse, blendMode: "ADD", frequency: 110 }],
      wisps: [
        "fx-light",
        { x: { min: 0, max: W }, y: { min: 0, max: H }, lifespan: 6000, speedY: { min: -10, max: -4 }, speedX: { min: -3, max: 3 }, scale: { min: 0.1, max: 0.2 }, tint: 0xa8ffd8, alpha: pulse, blendMode: "ADD", frequency: 260 },
      ],
    };
    const [texture, config] = configs[kind];
    const emitter = this.add.particles(0, 0, texture, config).setDepth(DEPTH.weather);
    // Steps of 100 ms rather than one frame: the same spread of particles in a sixth of the work.
    emitter.fastForward(kind === "snow" || kind === "leaves" ? 16_000 : 5000, 100);
    return emitter;
  }

  private nod() {
    if (!this.knight || this.hooks.reduced()) return;
    this.tweens.add({ targets: this.knight, y: this.knight.y - 3, duration: 110, yoyo: true, repeat: 1 });
  }

  private setGate(open: boolean) {
    this.gateOpen = open;
    const frames = open ? GATE_TOP.open : GATE_TOP.shut;
    this.gate.forEach((img, i) => img.setFrame(frames[i]));
  }

  /** The LP fee, as coins arcing from the gate into the well. More coins for a higher fee. */
  private coins(n: number) {
    if (this.hooks.reduced()) return;
    const from = { x: ARCH_X, y: px(ARCH_ROW) };
    for (let i = 0; i < n; i++) {
      const to = { x: px(SPOT.well.x) + (i % 2 ? -3 : 3), y: px(SPOT.well.y) - 6 };
      const coin = this.add.image(from.x, from.y, "town", 93).setDepth(900).setAlpha(0);
      this.tweens.addCounter({
        from: 0,
        to: 1,
        delay: i * 140,
        duration: 650,
        ease: "Sine.easeInOut",
        onStart: () => coin.setAlpha(1),
        onUpdate: (tw) => {
          const t = tw.getValue() ?? 0;
          coin.setPosition(lerp(from.x, to.x, t), lerp(from.y, to.y, t) - Math.sin(t * Math.PI) * 30);
        },
        onComplete: () => coin.destroy(),
      });
    }
  }

  private wait(ms: number): Promise<void> {
    return new Promise((done) => this.time.delayedCall(ms, done));
  }
}

/** Starts the village in `host`. The scene is ready once its two sheets have loaded. */
export function startVillage(host: HTMLElement, hooks: Hooks, theme?: ThemeId): { game: Phaser.Game; ready: Promise<VillageScene> } {
  const scene = new VillageScene();
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = host.clientWidth || COLS * TILE * 3;
  const h = host.clientHeight || ROWS * TILE * 3;
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: host,
    backgroundColor: "#3e8948",
    pixelArt: true,
    banner: false,
    scale: { mode: Phaser.Scale.NONE, width: Math.round(w * dpr), height: Math.round(h * dpr), zoom: 1 / dpr },
    input: { keyboard: false, activePointers: 2 },
    audio: { noAudio: true },
  });
  const ready = new Promise<VillageScene>((onReady) => {
    game.scene.add("village", scene, true, { ...hooks, onReady, theme });
  });
  return { game, ready };
}
