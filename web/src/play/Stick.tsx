import { useRef, useState } from "react";

import type { Dir } from "./village/VillageScene.ts";

/** How far the thumb must move from the centre, in CSS pixels, before the character walks. */
const DEAD = 12;

/**
 * An on-screen stick for phones: hold and push toward where to walk. Tapping the map still walks there, so
 * the stick is extra, and it is hidden on screens with a mouse (styles.css).
 */
export function Stick({ onDir }: { onDir: (d: Dir | null) => void }) {
  const base = useRef<HTMLDivElement>(null);
  const dir = useRef<Dir | null>(null);
  const active = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  function move(e: React.PointerEvent) {
    const r = base.current?.getBoundingClientRect();
    if (!r) return;
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy);
    const max = r.width / 2 - 14;
    if (len > max) {
      dx *= max / len;
      dy *= max / len;
    }
    setKnob({ x: dx, y: dy });
    const d: Dir | null = len < DEAD ? null : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
    if (d !== dir.current) {
      dir.current = d;
      onDir(d);
    }
  }

  function end(e: React.PointerEvent) {
    if (active.current !== e.pointerId) return;
    active.current = null;
    setKnob({ x: 0, y: 0 });
    if (dir.current) {
      dir.current = null;
      onDir(null);
    }
  }

  return (
    <div
      ref={base}
      className="g-stick"
      aria-hidden="true"
      onPointerDown={(e) => {
        active.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => active.current === e.pointerId && move(e)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <span className="g-stick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}
