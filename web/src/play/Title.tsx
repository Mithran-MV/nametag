import { useRef } from "react";

import { Link } from "../router.tsx";
import { LOOK_FRAMES } from "./presence-protocol.ts";
import { Sprite } from "./Sprite.tsx";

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

export const PROOF_URL = "https://github.com/Mithran-MV/nametag/blob/main/docs/PROOF.md";

/**
 * The title screen, over the live town. You pick a character and walk in; nobody types a name. Other visitors
 * see you as "visitor", or by your ENS name once the hook has enrolled it.
 */
export function Title({ look, onLook, onEnter }: { look: number; onLook: (frame: number) => void; onEnter: () => void }) {
  const group = useRef<HTMLDivElement>(null);
  const at = LOOKS.findIndex((l) => l.frame === look);

  // A radio group: the arrow keys move the pick, Tab leaves the group.
  function key(e: React.KeyboardEvent) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = LOOKS[(at + step + LOOKS.length) % LOOKS.length];
    onLook(next.frame);
    group.current?.querySelector<HTMLButtonElement>(`[data-frame="${next.frame}"]`)?.focus();
  }

  return (
    <section className="g-title" aria-labelledby="g-title-name">
      <div className="g-title-inner">
        <h1 id="g-title-name" className="g-title-name">
          Nametag
        </h1>
        <p className="g-title-line">
          A town on Sepolia where every swap wears a name tag. The knight at the gate is a Uniswap v4 hook: he prices each trade by who is trading, and every move you see
          here is a real event on chain.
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
