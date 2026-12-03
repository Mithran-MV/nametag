import type { Tier } from "./api.ts";
import { label, pct, tierName } from "./format.ts";

/**
 * The page's one ornament: a conference name badge. The band's colour is the swapper's tier, the name is
 * written in marker, and the foot says what the hook charges. An anonymous swapper has a blank badge; a
 * blocked one has its name struck out.
 */
export function Badge(props: { name: string | null; tier: Tier; feePips?: number; size?: "lg" | "md" | "sm"; stamp?: boolean; caption?: string }) {
  const { name, tier, feePips, size = "md", stamp, caption } = props;
  const foot = tier === "BLOCKED" ? "Blocked: swaps revert" : feePips === undefined ? tierName[tier] : `${tierName[tier]}, pays ${pct(feePips)}`;
  return (
    <figure className={`badge badge-${size} tier-${tier.toLowerCase()}${stamp ? " badge-stamp" : ""}${name ? "" : " badge-blank"}`} aria-label={`${name ?? "No name"}: ${foot}`}>
      <div className="badge-band">
        <span className="badge-hello">Hello</span>
        <span className="badge-my">my name is</span>
      </div>
      <div className="badge-body">
        <span className="badge-name">{name ? label(name) : "no name"}</span>
        {name && <span className="badge-full">{name}</span>}
      </div>
      <figcaption className="badge-foot">{caption ?? foot}</figcaption>
    </figure>
  );
}

/** A small inline mark for tables: the tier's colour and its fee. */
export function TierChip({ tier, feePips }: { tier: Tier; feePips?: number }) {
  return (
    <span className={`chip tier-${tier.toLowerCase()}`}>
      <span className="chip-dot" aria-hidden="true" />
      {tierName[tier]}
      {feePips !== undefined && tier !== "BLOCKED" ? ` ${pct(feePips)}` : ""}
    </span>
  );
}
