import type { CSSProperties } from "react";

/** The two Kenney sheets (CC0), 12 frames across and 11 down, 16 pixels each. */
const SHEET = { town: "/assets/kenney/tiny-town/tilemap_packed.png", dungeon: "/assets/kenney/tiny-dungeon/tilemap_packed.png" } as const;

/** One frame of a sheet, scaled to `size` CSS pixels with the pixels kept square. Decorative: say who it is in text beside it. */
export function Sprite({ sheet = "dungeon", frame, size = 48, className, style: more }: { sheet?: keyof typeof SHEET; frame: number; size?: number; className?: string; style?: CSSProperties }) {
  const style: CSSProperties = {
    ...more,
    width: size,
    height: size,
    backgroundImage: `url(${SHEET[sheet]})`,
    backgroundSize: `${12 * size}px ${11 * size}px`,
    backgroundPosition: `${-(frame % 12) * size}px ${-Math.floor(frame / 12) * size}px`,
  };
  return <span aria-hidden="true" className={`g-sprite${className ? ` ${className}` : ""}`} style={style} />;
}
