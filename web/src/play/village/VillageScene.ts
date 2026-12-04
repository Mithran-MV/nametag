import * as Phaser from "phaser";

import type { Tier } from "../../api.ts";
import { COLS, GATE_TOP, PIECES, ROWS, SPOT, TILE, castWalkable, findPath, groundFrame, inside, placeAt, placeById, placeNear, standFor, walkable, type Cell, type PlaceId } from "./map.ts";
import type { Overlay, Tone } from "./overlay.ts";
import { FRAME, lpEarned, stampOf, type Beat, type Who } from "./story.ts";

/**
 * The village, drawn with Phaser 4. It holds no data of its own: React hands it the cast and one beat per
 * feed row, and it opens nothing itself, it tells React which place the visitor reached.
 */
export type Hooks = {
  overlay: Overlay;
  /** The place the visitor now stands at, or null. */
  onNear: (id: PlaceId | null) => void;
  /** The visitor walked into a place, or pressed to use the one they stand at. */
  onOpen: (id: PlaceId) => void;
  /** A beat starts playing, or was skipped in a burst: React adds its line to the log either way. */
  onBeat: (b: Beat, skipped?: boolean) => void;
  /** Every queued beat has played. */
  onIdle: () => void;
  /** prefers-reduced-motion: the cast then moves without walking and no coins fly. */
  reduced: () => boolean;
};

export type Dir = "up" | "down" | "left" | "right";
const DIRS: Record<Dir, Cell> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

type Actor = { who: Who; sprite: Phaser.GameObjects.Sprite; cell: Cell; home?: Cell; tier?: Tier };

const PLAYER_STEP = 150;
const CAST_STEP = 190;
/** The most beats waiting at once. Older ones are dropped, so a burst of events never queues minutes of walking. */
const QUEUE_MAX = 6;
const COINS: Record<Tier, number> = { ANON: 4, PROBATION: 3, VERIFIED: 2, TRUSTED: 1, BLOCKED: 0 };

const px = (c: number) => c * TILE + TILE / 2;
/** The gate's arch spans two tiles; its opening is the line between them. */
const ARCH_X = GATE_TOP.x * TILE + TILE;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Characters draw over anything on their row, and under anything on the rows in front of them. */
const depthOf = (row: number, layer: number) => row * 10 + layer;


export class VillageScene extends Phaser.Scene {
  private hooks!: Hooks;
  private actors = new Map<string, Actor>();
  private player!: Actor;
  private gate: Phaser.GameObjects.Image[] = [];
  private knight?: Phaser.GameObjects.Image;
  private held: Dir | null = null;
  /** The last direction pressed: a tap shorter than a frame still takes one step. */
  private tap: Dir | null = null;
  private route: Cell[] = [];
  private openOnArrival: PlaceId | null = null;
  private moving = false;
  private near: PlaceId | null = null;
  private queue: Beat[] = [];
  private playing = false;
  /** The visitor's own swap is playing: their character is the one walking, so input waits. */
  private youBusy = false;
  /** A panel is open over the village: beats wait, so none plays unseen. */
  private paused = false;

  constructor() {
    super("village");
  }

  private onReady?: (s: VillageScene) => void;

  init(data: Hooks & { onReady?: (s: VillageScene) => void }) {
    this.hooks = data;
    this.onReady = data.onReady;
  }

  preload() {
    const f16 = { frameWidth: 16, frameHeight: 16 };
    this.load.spritesheet("town", "/assets/kenney/tiny-town/tilemap_packed.png", f16);
    this.load.spritesheet("dungeon", "/assets/kenney/tiny-dungeon/tilemap_packed.png", f16);
  }

  create() {
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) this.add.image(px(x), px(y), "town", groundFrame(x, y)).setDepth(0);
    for (const p of PIECES) {
      const img = this.add
        .image(px(p.x), px(p.y), p.sheet, p.frame)
        .setFlipX(Boolean(p.flipX))
        .setDepth(p.stack !== undefined ? depthOf(p.stack, 7) : depthOf(p.y, 5));
      if (p.sheet === "town" && p.y === GATE_TOP.y && (p.frame === GATE_TOP.shut[0] || p.frame === GATE_TOP.shut[1])) this.gate.push(img);
      if (p.sheet === "dungeon" && p.frame === FRAME.knight) this.knight = img;
    }
    this.player = this.spawn({ key: "you", role: "you", label: "You", name: null, frame: FRAME.you }, SPOT.playerStart);
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointer(p));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.hooks.overlay.clear());
    this.onReady?.(this);
  }

  /** Fits the map to the host: the canvas holds device pixels, the camera scales 16 px tiles up to fill it. */
  fit(cssWidth: number, cssHeight: number, dpr: number) {
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    this.scale.setZoom(1 / dpr);
    this.scale.resize(w, h);
    const cam = this.cameras.main;
    cam.setZoom(Math.min(w / (COLS * TILE), h / (ROWS * TILE)));
    cam.centerOn((COLS * TILE) / 2, (ROWS * TILE) / 2);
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
    this.openOnArrival = id;
    if (s.path.length === 0 && !this.moving) this.arrive();
  }

  /** Enter, E or Space: opens the place the visitor stands at. */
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
    this.openOnArrival = null;
    this.route = findPath(this.player.cell, c);
  }

  update() {
    for (const a of this.actors.values()) {
      const shown = a.sprite.visible && a.sprite.alpha > 0.4;
      this.hooks.overlay.move(a.who.key, Math.round(a.sprite.x), Math.round(a.sprite.y - 9), shown);
    }
    if (this.moving || this.youBusy) return;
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

  private arrive() {
    const at = placeNear(this.player.cell)?.id ?? null;
    if (at !== this.near) {
      this.near = at;
      this.hooks.onNear(at);
    }
    if (this.route.length === 0 && this.openOnArrival) {
      const id = this.openOnArrival;
      this.openOnArrival = null;
      if (at === id && !this.paused) this.hooks.onOpen(id);
    }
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
        this.say(a, b.kind === "graded" ? `${b.toxic ? "Toxic" : "Clean"} trade · score ${b.score}` : "Name pruned", b.kind === "graded" && !b.toxic ? "good" : "bad");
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
    await this.glide(a, ARCH_X, px(5), CAST_STEP);
    a.sprite.setDepth(depthOf(4, 4));
    this.fade(a, 0);
    await this.glide(a, ARCH_X, px(4), CAST_STEP);
    this.hooks.overlay.bubble(px(SPOT.well.x), px(SPOT.well.y) - 12, `+${lpEarned(b)} to LPs`, "lp", 2400);
    await this.wait(1100);
    this.fade(a, 1);
    await this.glide(a, ARCH_X, px(5), CAST_STEP);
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

  // ---------------------------------------------------------------- moving and effects

  private async walk(a: Actor, to: Cell) {
    const path = findPath(a.cell, to, castWalkable);
    for (const c of path) await this.step(a, c, CAST_STEP);
  }

  private async step(a: Actor, c: Cell, ms: number, user = false) {
    a.sprite.setDepth(depthOf(Math.max(c.y, a.cell.y), 6));
    a.cell = { ...c };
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

  private nod() {
    if (!this.knight || this.hooks.reduced()) return;
    this.tweens.add({ targets: this.knight, y: this.knight.y - 3, duration: 110, yoyo: true, repeat: 1 });
  }

  private setGate(open: boolean) {
    const frames = open ? GATE_TOP.open : GATE_TOP.shut;
    this.gate.forEach((img, i) => img.setFrame(frames[i]));
  }

  /** The LP fee, as coins arcing from the gate into the well. More coins for a higher fee. */
  private coins(n: number) {
    if (this.hooks.reduced()) return;
    const from = { x: ARCH_X, y: px(5) };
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
export function startVillage(host: HTMLElement, hooks: Hooks): { game: Phaser.Game; ready: Promise<VillageScene> } {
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
    game.scene.add("village", scene, true, { ...hooks, onReady });
  });
  return { game, ready };
}
