import type { Tier } from "../../api.ts";
import { COLS, ROWS, TILE } from "./map.ts";

/**
 * The text over the village, in the page's own HTML rather than on the canvas: name tags that follow the
 * characters, the knight's fee stamps and short bubbles. The canvas keeps the pixel art; text stays sharp,
 * uses the page's fonts and tier colours, and a screen reader gets the same lines from the log beside it.
 * Positions are world pixels (16 per tile), placed as percentages of the map.
 */
export type Tone = "good" | "bad" | "lp" | "emote" | `tier-${Lowercase<Tier>}`;

const W = COLS * TILE;
const H = ROWS * TILE;

export class Overlay {
  private tags = new Map<string, { el: HTMLElement; x: number; y: number; shown: boolean }>();

  /** `anchor`, if given, gets --you-x and --you-y: the point just under the visitor's feet, for the talk prompt. */
  constructor(
    private root: HTMLElement,
    private anchor?: HTMLElement,
  ) {}

  /** Adds or updates a character's name tag. */
  tag(key: string, text: string, tier?: Tier) {
    let t = this.tags.get(key);
    if (!t) {
      const el = document.createElement("span");
      el.setAttribute("aria-hidden", "true");
      this.root.appendChild(el);
      t = { el, x: -1, y: -1, shown: true };
      this.tags.set(key, t);
    }
    t.el.className = `v-tag${key === "you" ? " v-tag-you" : key.startsWith("peer:") ? " v-tag-peer" : ""}${tier ? ` tier-${tier.toLowerCase()}` : ""}`;
    t.el.textContent = text;
  }

  move(key: string, x: number, y: number, shown: boolean) {
    const t = this.tags.get(key);
    if (!t) return;
    if (t.x !== x || t.y !== y) {
      t.el.style.left = `${(x / W) * 100}%`;
      t.el.style.top = `${(y / H) * 100}%`;
      // The tag sits 9 world pixels over the sprite's centre; its feet are 8 under it.
      if (key === "you" && this.anchor) {
        this.anchor.style.setProperty("--you-x", `${(x / W) * 100}%`);
        this.anchor.style.setProperty("--you-y", `${((y + 18) / H) * 100}%`);
      }
      t.x = x;
      t.y = y;
    }
    if (t.shown !== shown) {
      t.el.style.opacity = shown ? "" : "0";
      t.shown = shown;
    }
  }

  remove(key: string) {
    this.tags.get(key)?.el.remove();
    this.tags.delete(key);
  }

  /** A short line that rises over a spot and fades. `big` is the knight's stamp. */
  bubble(x: number, y: number, text: string, tone: Tone, ms = 2600, big = false) {
    const el = document.createElement("span");
    el.setAttribute("aria-hidden", "true");
    // A tier tone uses the page's own tier class, which sets --tier and --on-tier.
    el.className = `v-bubble ${tone.startsWith("tier-") ? tone : `v-${tone}`}${big ? " v-stamp" : ""}`;
    el.textContent = text;
    el.style.left = `${(x / W) * 100}%`;
    el.style.top = `${(y / H) * 100}%`;
    el.style.setProperty("--life", `${ms}ms`);
    this.root.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  clear() {
    for (const t of this.tags.values()) t.el.remove();
    this.tags.clear();
    this.root.querySelectorAll(".v-bubble").forEach((b) => b.remove());
  }
}
