import { useEffect, useMemo, useState } from "react";

import type { FeedRow, Status, Tier } from "../api.ts";
import { explorerOf } from "../data.tsx";
import { label, pct, short } from "../format.ts";

/** One guest at the door: a real swap (or the real refusal) from the pool on Sepolia. */
type Guest = { name: string | null; tier: Tier; feePips?: number; tx?: string };

const VERDICT: Record<Tier, string> = {
  ANON: "No name. Pays the stranger's rate.",
  PROBATION: "New name. Pays while it builds a record.",
  VERIFIED: "Known name. Pays the base rate.",
  TRUSTED: "A regular with a clean record. Pays the least.",
  BLOCKED: "Caught front-running. Turned away: a swap under this name reverts.",
};

/**
 * The hero's moving part: the pool's recent guests walk up to the door one at a time, the hook stamps each
 * name tag with what it pays, and they go in, or get turned away. Every guest is a real event from the feed.
 */
export function Door({ rows, status, refusalName, refusalTx }: { rows?: FeedRow[]; status?: Status; refusalName?: string; refusalTx?: string | null }) {
  const guests = useMemo(() => pickGuests(rows, status, refusalName, refusalTx), [rows, status, refusalName, refusalTx]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const still = usePrefersReducedMotion();

  useEffect(() => {
    if (paused || guests.length < 2) return;
    const t = setInterval(() => setI((n) => (n + 1) % guests.length), 3200);
    return () => clearInterval(t);
  }, [paused, guests.length]);

  if (guests.length === 0) {
    return (
      <div className="door door-loading" aria-hidden="true">
        <div className="door-frame">
          <span className="door-sign">The pool</span>
        </div>
      </div>
    );
  }

  const g = guests[i % guests.length];
  const explorer = explorerOf(status);
  return (
    <figure className="door" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} aria-label="Recent swaps at the Nametag pool, stamped by the hook">
      <div className="door-stage">
        <div className="door-frame" aria-hidden="true">
          <span className="door-sign">The pool</span>
          <span className="door-light" />
        </div>
        <div key={`${i}-${g.tx ?? g.name}`} className={`door-guest${still ? " is-still" : ""}${g.tier === "BLOCKED" ? " is-denied" : ""}`}>
          <Tag guest={g} />
        </div>
      </div>
      <figcaption className="door-caption" aria-live="polite">
        <span className="door-who">{g.name ?? "A swapper with no name"}</span>
        <span className="door-verdict">{VERDICT[g.tier]}</span>
        {g.tx && (
          <a className="door-tx" href={`${explorer}/tx/${g.tx}`}>
            {g.tier === "BLOCKED" ? "The refused swap" : "The swap"} on Etherscan: {short(g.tx, 4)}
          </a>
        )}
      </figcaption>
      {guests.length > 1 && (
        <div className="door-dots" role="group" aria-label="Pick a guest">
          {guests.map((x, n) => (
            <button
              key={n}
              type="button"
              className={n === i % guests.length ? "is-on" : ""}
              aria-label={`${x.name ?? "no name"}, ${x.tier === "BLOCKED" ? "turned away" : `paid ${pct(x.feePips ?? 0)}`}`}
              onClick={() => {
                setI(n);
                setPaused(true);
              }}
            />
          ))}
        </div>
      )}
    </figure>
  );
}

function Tag({ guest }: { guest: Guest }) {
  const { name, tier, feePips } = guest;
  return (
    <div className={`tag tier-${tier.toLowerCase()}`}>
      <div className="tag-band">
        <span className="tag-hello">Hello</span>
        <span className="tag-my">my name is</span>
      </div>
      <div className="tag-body">
        <span className={`tag-name${name ? "" : " tag-noname"}`}>{name ? label(name) : "?"}</span>
        <span className="tag-full">{name ?? "no name"}</span>
      </div>
      <span className="tag-stamp" aria-hidden="true">
        {tier === "BLOCKED" ? "DENIED" : pct(feePips ?? 0)}
      </span>
    </div>
  );
}

/** Up to seven recent swaps, one per name and fee so the loop shows the range, plus the recorded refusal. */
function pickGuests(rows: FeedRow[] | undefined, status: Status | undefined, refusalName?: string, refusalTx?: string | null): Guest[] {
  const out: Guest[] = [];
  const seen = new Set<string>();
  // The turned-away guest is the name the server's refusal check is about, so the recorded refusal is its own.
  const turnedAway = refusalName ?? status?.fleet.find((a) => a.label === "sniper")?.name ?? null;
  for (const r of rows ?? []) {
    // Test runs of the visitor path leave e2e-* names, and a blocked name's old swaps would show it let in:
    // the door shows the pool's regular cast, and the blocked one only at the door.
    if (r.kind !== "swap" || r.name?.startsWith("e2e-") || (turnedAway && r.name === turnedAway)) continue;
    const key = `${r.name ?? "-"}:${r.feePips}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: r.name, tier: r.tier, feePips: r.feePips, tx: r.tx });
    if (out.length >= 7) break;
  }
  if (turnedAway) out.push({ name: turnedAway, tier: "BLOCKED", tx: refusalTx ?? undefined });
  // Order by fee so the loop reads as a ladder: stranger, newcomer, regular, turned away.
  const rank: Record<Tier, number> = { ANON: 0, PROBATION: 1, VERIFIED: 2, TRUSTED: 3, BLOCKED: 4 };
  return out.sort((a, b) => rank[a.tier] - rank[b.tier]);
}

function usePrefersReducedMotion(): boolean {
  const [still, setStill] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setStill(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return still;
}
