import { useEffect, useRef, useState } from "react";

import { Sprite } from "./Sprite.tsx";
import type { Choice, Talk } from "./talk.ts";

/** Characters a second, for the typed-out lines. */
const CPS = 55;

/**
 * The conversation box at the foot of the screen, as in a role-playing game: the speaker's portrait, their
 * lines typed out one at a time, then the choices. Enter or Space shows the whole line, then the next one;
 * 1 to 4 pick a choice; Escape leaves. With reduced motion every line shows whole at once.
 */
export function Dialogue({ talk, reduced, onChoose, onClose }: { talk: Talk; reduced: boolean; onChoose: (c: Choice) => void; onClose: () => void }) {
  const [line, setLine] = useState(0);
  const [shown, setShown] = useState(0);
  const box = useRef<HTMLElement>(null);
  const text = talk.lines[line] ?? "";
  const typing = !reduced && shown < text.length;
  const last = line >= talk.lines.length - 1;

  useEffect(() => {
    setLine(0);
  }, [talk]);

  useEffect(() => {
    setShown(0);
    if (reduced) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const n = Math.min(text.length, Math.floor(((now - start) / 1000) * CPS));
      setShown(n);
      if (n < text.length) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [text, reduced]);

  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, [talk]);

  function next() {
    if (typing) setShown(text.length);
    else if (!last) setLine((l) => l + 1);
  }

  function key(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if ((e.key === "Enter" || e.key === " ") && e.target === box.current) {
      e.preventDefault();
      next();
    } else if (!typing && last && /^[1-9]$/.test(e.key)) {
      const c = talk.choices[Number(e.key) - 1];
      if (c) {
        e.preventDefault();
        onChoose(c);
      }
    }
  }

  return (
    <section ref={box} className="g-talk" role="dialog" aria-labelledby="g-talk-who" tabIndex={-1} onKeyDown={key} onClick={(e) => e.target === e.currentTarget && next()}>
      <div className="g-talk-face">
        <Sprite sheet={talk.portrait.sheet} frame={talk.portrait.frame} size={64} />
      </div>
      <div className="g-talk-body">
        <p id="g-talk-who" className="g-talk-who">
          {talk.who}
        </p>
        {/* The typed text is for the eye; a screen reader gets each line whole. */}
        <p className="g-talk-line" aria-hidden="true" onClick={next}>
          {reduced ? text : text.slice(0, shown)}
          {typing && <span className="g-talk-caret" />}
        </p>
        <p className="visually-hidden" aria-live="polite">
          {text}
        </p>
        {!last || typing ? (
          <button type="button" className="g-talk-next" onClick={next}>
            {typing ? "Show all" : "Next"} <kbd>Enter</kbd>
          </button>
        ) : (
          <ol className="g-talk-choices">
            {talk.choices.map((c, i) => (
              <li key={c.label}>
                <button type="button" className={`g-choice${i === 0 ? " is-main" : ""}`} onClick={() => onChoose(c)}>
                  <kbd aria-hidden="true">{i + 1}</kbd>
                  {c.label}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
      <button type="button" className="g-talk-close" aria-label="Leave the conversation" onClick={onClose}>
        ×
      </button>
    </section>
  );
}
