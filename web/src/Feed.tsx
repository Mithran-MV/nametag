import { useState } from "react";

import type { Feed as FeedData, FeedRow, Status } from "./api.ts";
import { TierChip } from "./Badge.tsx";
import { ago, decimalsOf, label, short, units } from "./format.ts";

/** What the hook did, newest first: priced swaps, grades, blocks and enrolments, all from Sepolia logs. */
export function Feed({ rows, counts, status, ready }: { rows?: FeedRow[]; counts?: FeedData["counts"]; status?: Status; ready?: boolean }) {
  const [limit, setLimit] = useState(25);
  const explorer = status?.explorer ?? "https://sepolia.etherscan.io";
  const pos = status?.pool.seededPosition;
  return (
    <section className="section" aria-labelledby="feed-title">
      <div className="section-head">
        <h2 id="feed-title">What the hook did</h2>
        <p>Every swap on the pool since it opened, with the tier the hook charged and the fee that went to LPs. Grades and blocks appear as they happen.</p>
      </div>
      {status && (
        <dl className="stats">
          <div>
            <dt>LP fees earned by the pool's seeded position</dt>
            <dd>
              {units(pos!.feesNtUSD, 6, 2)} ntUSD and {units(pos!.feesNtETH, 18, 4)} ntETH
            </dd>
          </div>
          <div>
            <dt>Price</dt>
            <dd>1 ntETH = {status.pool.usdPerEth.toLocaleString("en-US", { maximumFractionDigits: 2 })} ntUSD</dd>
          </div>
          <div>
            <dt>Swaps priced</dt>
            <dd>{counts?.swaps ?? "…"}</dd>
          </div>
          <div>
            <dt>Agents blocked</dt>
            <dd>{counts?.blocked ?? "…"}</dd>
          </div>
        </dl>
      )}
      {!ready && <p className="notice">Reading the hook's events from Sepolia. The first read takes a few seconds.</p>}
      {ready && rows && rows.length === 0 && <p className="notice">No swaps yet. Use the buttons above to send the first one.</p>}
      {rows && rows.length > 0 && (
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
              {rows.slice(0, limit).map((r) => (
                <tr key={`${r.tx}:${r.logIndex}`} className={`feed-${r.kind}`}>
                  <td className="feed-when">
                    {ago(r.time) || `block ${r.block}`}
                  </td>
                  <td className="feed-who">
                    {r.name ? <span className="feed-name">{label(r.name)}</span> : <span className="feed-noname">no name</span>}
                    {r.kind === "swap" && r.senderLabel && <span className="feed-sender">{r.senderLabel}</span>}
                  </td>
                  <td>{describe(r)}</td>
                  <td>{r.kind === "swap" ? <TierChip tier={r.tier} feePips={r.feePips} /> : r.kind === "blocked" ? <TierChip tier="BLOCKED" /> : null}</td>
                  <td className="feed-num">{r.kind === "swap" ? `${units(r.lpFee, decimalsOf(r.tokenIn), 6)} ${r.tokenIn}` : ""}</td>
                  <td>
                    <a href={`${explorer}/tx/${r.tx}`} aria-label={`Transaction ${r.tx}`}>
                      {short(r.tx, 4)}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && rows.length > limit && (
        <button type="button" className="button button-quiet" onClick={() => setLimit((l) => l + 50)}>
          Show older events
        </button>
      )}
    </section>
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
