import { Fragment, useState } from "react";

import type { FeedRow } from "../api.ts";
import { TierChip } from "../Badge.tsx";
import { explorerOf, useLive } from "../data.tsx";
import { ago, decimalsOf, label, short, units } from "../format.ts";

const FILTERS: { key: FeedRow["kind"] | "all"; label: string }[] = [
  { key: "all", label: "Everything" },
  { key: "swap", label: "Swaps" },
  { key: "graded", label: "Grades" },
  { key: "blocked", label: "Blocks" },
  { key: "enrolled", label: "Enrolments" },
];

/** What the hook did, newest first: priced swaps, grades, blocks and enrolments, all from Sepolia logs. */
export function LiveView() {
  const { status, feed } = useLive();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [limit, setLimit] = useState(30);
  const explorer = explorerOf(status);
  const pos = status?.pool.seededPosition;
  // Past the first `recent` rows the feed keeps only blocks, enrolments and each name's latest grade and swaps.
  const recent = feed?.recent ?? Number.POSITIVE_INFINITY;
  const rows = (feed?.rows ?? [])
    .map((r, i) => ({ r, older: i >= recent }))
    .filter(({ r }) => filter === "all" || r.kind === filter || (filter === "enrolled" && r.kind === "unenrolled"));
  const count = (k: FeedRow["kind"]) => (feed?.rows ?? []).filter((r) => r.kind === k).length;

  return (
    <div className="view">
      <div className="view-head">
        <h1>Live at the door</h1>
        <p>The hook's events on Sepolia, newest first, read from its logs. New ones appear within a few seconds.</p>
      </div>
      <dl className="stat-strip">
        <div>
          <dt>Earned by the pool's LPs</dt>
          <dd>{pos ? `${units(pos.feesNtUSD, 6, 2)} ntUSD + ${units(pos.feesNtETH, 18, 4)} ntETH` : "…"}</dd>
        </div>
        <div>
          <dt>Swaps priced</dt>
          <dd>{feed?.counts.swaps ?? "…"}</dd>
        </div>
        <div>
          <dt>Agents blocked</dt>
          <dd>{feed?.counts.blocked ?? "…"}</dd>
        </div>
        <div>
          <dt>Price</dt>
          <dd>{status ? `${status.pool.usdPerEth.toLocaleString("en-US", { maximumFractionDigits: 2 })} ntUSD` : "…"}</dd>
        </div>
      </dl>

      <div className="filters" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className={`filter${filter === f.key ? " is-on" : ""}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
            {f.key !== "all" && feed && <span className="filter-n">{f.key === "enrolled" ? count("enrolled") + count("unenrolled") : count(f.key)}</span>}
          </button>
        ))}
      </div>

      {!feed?.ready && <p className="notice">Reading the hook's events from Sepolia. The first read takes a few seconds.</p>}
      {feed?.ready && rows.length === 0 && <p className="notice">Nothing of this kind yet.</p>}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="feed">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What happened</th>
                <th scope="col">Tier and fee</th>
                <th scope="col">To LPs</th>
                <th scope="col">Tx</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map(({ r, older }, i, shown) => (
                <Fragment key={`${r.tx}:${r.logIndex}`}>
                  {older && !shown[i - 1]?.older && (
                    <tr className="feed-gap">
                      <td colSpan={6}>Older events, in part: every block and enrolment, plus each name's latest grade and its latest swap at each tier.</td>
                    </tr>
                  )}
                  <tr className={`feed-${r.kind}`}>
                    <td className="feed-when">{ago(r.time) || `block ${r.block}`}</td>
                    <td className="feed-who">
                      {r.name ? <span className="feed-name">{label(r.name)}</span> : <span className="feed-noname">no name</span>}
                      {r.kind === "swap" && r.senderLabel && <span className="feed-sender">{r.senderLabel}</span>}
                    </td>
                    <td className="feed-what">{describe(r)}</td>
                    <td className="feed-tier">{r.kind === "swap" ? <TierChip tier={r.tier} feePips={r.feePips} /> : r.kind === "blocked" ? <TierChip tier="BLOCKED" /> : null}</td>
                    <td className="feed-num">{r.kind === "swap" ? `${units(r.lpFee, decimalsOf(r.tokenIn), 6)} ${r.tokenIn}` : ""}</td>
                    <td className="feed-tx">
                      <a href={`${explorer}/tx/${r.tx}`} aria-label={`Transaction ${r.tx}`}>
                        {short(r.tx, 4)}
                      </a>
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit && (
        <button type="button" className="button button-quiet" onClick={() => setLimit((l) => l + 50)}>
          Show older events
        </button>
      )}
    </div>
  );
}

function describe(r: FeedRow): string {
  switch (r.kind) {
    case "swap": {
      const out = r.tokenIn === "ntUSD" ? "ntETH" : "ntUSD";
      return `Swapped ${units(r.amountIn, decimalsOf(r.tokenIn))} ${r.tokenIn} for ${units(r.amountOut, decimalsOf(out))} ${out}`;
    }
    case "graded":
      return `${r.toxic ? "Graded toxic" : "Graded clean"}: score ${r.score} after ${r.graded} graded trades`;
    case "blocked":
      return "Blocked: its swaps now revert";
    case "enrolled":
      return `Enrolled as ERC-8004 agent ${r.agentId}`;
    case "unenrolled":
      return "Unenrolled: the name no longer gets a tier";
  }
}
