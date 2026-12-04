import { useRef } from "react";

import { Link } from "../router.tsx";
import { LOOK_FRAMES } from "./presence-protocol.ts";
import { Sprite } from "./Sprite.tsx";
import { isThemeId, THEMES, type ThemeId } from "./village/themes.ts";

const LOOK_NAMES: Record<(typeof LOOK_FRAMES)[number], string> = { 85: "Adventurer", 108: "Slime", 109: "Cyclops", 110: "Crab", 121: "Ghost", 120: "Bat" };
/** The characters a visitor can play: none of them is a keeper or a fleet agent, so nobody mistakes you for the clerk. */
export const LOOKS = LOOK_FRAMES.map((frame) => ({ frame, name: LOOK_NAMES[frame] }));

const LOOK_KEY = "nametag:look";

export function recallLook(): number {
  try {
    const n = Number(localStorage.getItem(LOOK_KEY));
    return LOOKS.some((l) => l.frame === n) ? n : LOOKS[0].frame;
  } catch {
    return LOOKS[0].frame;
  }
}

export function keepLook(frame: number) {
  try {
    localStorage.setItem(LOOK_KEY, String(frame));
  } catch {
    // Private windows may refuse storage; the pick still holds for this visit.
  }
}

const MAP_KEY = "nametag:map";

export function recallMap(): ThemeId {
  try {
    const v = localStorage.getItem(MAP_KEY);
    return isThemeId(v) ? v : THEMES[0].id;
  } catch {
    return THEMES[0].id;
  }
}

export function keepMap(id: ThemeId) {
  try {
    localStorage.setItem(MAP_KEY, id);
  } catch {
    // The pick still holds for this visit.
  }
}

/** A radio group of buttons that the arrow keys move through, as one Tab stop. */
function arrows<T>(items: readonly T[], at: number, pick: (t: T) => void, focus: (t: T) => void) {
  return (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = items[(at + step + items.length) % items.length];
    pick(next);
    focus(next);
  };
}

export const PROOF_URL = "https://github.com/Mithran-MV/nametag/blob/main/docs/PROOF.md";

/**
 * The title screen, over the live town. You pick a character and a map, and walk in; nobody types a name.
 * Other visitors see you as "visitor": presence carries no names (ADR-0009, as built). The town behind the
 * title turns into the map you pick, so the pick is its own preview (ADR-0010).
 */
export function Title({
  look,
  onLook,
  map,
  onMap,
  onEnter,
}: {
  look: number;
  onLook: (frame: number) => void;
  map: ThemeId;
  onMap: (id: ThemeId) => void;
  onEnter: () => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const maps = useRef<HTMLDivElement>(null);
  const key = arrows(LOOKS, LOOKS.findIndex((l) => l.frame === look), (l) => onLook(l.frame), (l) => group.current?.querySelector<HTMLButtonElement>(`[data-frame="${l.frame}"]`)?.focus());
  const mapKey = arrows(THEMES, THEMES.findIndex((t) => t.id === map), (t) => onMap(t.id), (t) => maps.current?.querySelector<HTMLButtonElement>(`[data-map="${t.id}"]`)?.focus());

  return (
    <section className="g-title" aria-labelledby="g-title-name">
      <div className="g-title-inner">
        <h1 id="g-title-name" className="g-title-name">
          Nametag
        </h1>
        <p className="g-title-line">
          A town on Sepolia where every swap wears a name tag. The knight at the gate is a Uniswap v4 hook: he prices each trade by who is trading, and every agent that walks
          through his gate is a real event on chain.
        </p>

        <p id="g-title-pick" className="g-title-label">
          Pick your character
        </p>
        <div ref={group} className="g-looks" role="radiogroup" aria-labelledby="g-title-pick" onKeyDown={key}>
          {LOOKS.map((l) => (
            <button
              key={l.frame}
              type="button"
              role="radio"
              aria-checked={l.frame === look}
              tabIndex={l.frame === look ? 0 : -1}
              data-frame={l.frame}
              className="g-look"
              onClick={() => onLook(l.frame)}
              onDoubleClick={onEnter}
            >
              <Sprite frame={l.frame} size={56} />
              <span>{l.name}</span>
            </button>
          ))}
        </div>

        <p id="g-title-map" className="g-title-label">
          Pick your map
        </p>
        <div ref={maps} className="g-maps" role="radiogroup" aria-labelledby="g-title-map" onKeyDown={mapKey}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={t.id === map}
              tabIndex={t.id === map ? 0 : -1}
              data-map={t.id}
              className="g-map"
              title={t.line}
              onClick={() => onMap(t.id)}
              onDoubleClick={onEnter}
            >
              <Sprite sheet={t.icon.sheet} frame={t.icon.frame} size={32} style={t.icon.filter ? { filter: t.icon.filter } : undefined} />
              <span>{t.name}</span>
            </button>
          ))}
        </div>
        <p className="g-map-line" aria-live="polite">
          {THEMES.find((t) => t.id === map)?.line}
        </p>

        <button type="button" className="g-enter" onClick={onEnter} autoFocus>
          Enter the town
        </button>
        <p className="g-title-keys">Walk with the arrow keys or WASD, or click where to go. Press E to talk. On a phone, tap.</p>
        <p className="g-title-links">
          <Link to="/classic">The classic site</Link>
          <span aria-hidden="true">·</span>
          <a href={PROOF_URL} target="_blank" rel="noreferrer">
            The proof, on GitHub
          </a>
        </p>
      </div>
    </section>
  );
}
