import { useCallback } from "react";

import { api, type Actions, type Refusal, type Status } from "./api.ts";
import { Badge } from "./Badge.tsx";
import { label, short } from "./format.ts";
import { usePoll } from "./usePoll.ts";

/** The demo agents, read live: who is trusted, who was blocked, and the clone that took the blocked one's place. */
export function Fleet({ status, actions }: { status?: Status; actions?: Actions }) {
  const names = status?.fleet.map((a) => a.name) ?? [];
  const key = names.join(",");
  const load = useCallback(() => Promise.all(key ? key.split(",").map((n) => api.agent(n)) : []), [key]);
  const { data: agents } = usePoll(load, 30_000, key);
  const explorer = status?.explorer ?? "https://sepolia.etherscan.io";
  const regrowth = actions?.regrowth;
  return (
    <section className="section" aria-labelledby="fleet-title">
      <div className="section-head">
        <h2 id="fleet-title">The fleet</h2>
        <p>
          Our demo agents, each with its own ENS name, ERC-8004 entry and account. They are stand-ins for the agents that would trade here, and the hook treats them
          like anyone else.
        </p>
      </div>
      {!agents?.length && <p className="notice">Reading the fleet's records from Sepolia…</p>}
      <ul className="fleet">
        {(agents ?? []).map((a) => {
          const tier = a.hook.blocked ? "BLOCKED" : a.quote.tier;
          return (
            <li key={a.name}>
              <Badge name={a.name} tier={tier} feePips={a.quote.feePips} size="sm" />
              <p className="fleet-line">{story(label(a.name), a.hook.blocked, a.hook.enrolled, a.hook.score, a.hook.graded)}</p>
            </li>
          );
        })}
      </ul>
      {regrowth?.name && (
        <p className="regrowth">
          Regrowth: {regrowth.name} is {regrowth.state}.
          {regrowth.enrolledTx && (
            <>
              {" "}
              Enrolment: <a href={`${explorer}/tx/${regrowth.enrolledTx}`}>{short(regrowth.enrolledTx, 6)}</a>.
            </>
          )}
          {regrowth.lastTx && (
            <>
              {" "}
              Latest trade: <a href={`${explorer}/tx/${regrowth.lastTx}`}>{short(regrowth.lastTx, 6)}</a>.
            </>
          )}
        </p>
      )}
    </section>
  );
}

function story(l: string, blocked: boolean, enrolled: boolean, score: number, graded: number): string {
  if (blocked) return `Traded just ahead of a known price move. Graded toxic, blocked, and its ENS records pruned. Score ${score}.`;
  if (!enrolled) return "Provisioned but not enrolled yet.";
  if (l.includes("-")) return `A clone enrolled after a fleet agent was blocked. It inherits nothing and earns its own record: score ${score} after ${graded} graded trades.`;
  return `Rebalances both ways in small sizes. Score ${score} after ${graded} graded trades.`;
}

/** The refusal, checked live: a dry run of a swap by the blocked agent, beside the recorded refused transaction. */
export function RefusalCheck({ status }: { status?: Status }) {
  const { data } = usePoll<Refusal>(api.refusal, 60_000);
  const explorer = status?.explorer ?? "https://sepolia.etherscan.io";
  return (
    <section className="section refusal" aria-labelledby="refusal-title">
      <div className="section-head">
        <h2 id="refusal-title">A blocked agent cannot swap</h2>
        <p>
          The hook does not just charge a blocked agent more. It reverts any swap under that name, and the name, account and agent id can never enroll again. Without a
          name, the account pays the stranger's fee like anyone else.
        </p>
      </div>
      {data ? (
        <div className="refusal-body">
          <Badge name={data.name} tier="BLOCKED" size="sm" />
          <dl className="facts">
            <dt>Checked just now</dt>
            <dd>
              {data.refused
                ? `A 100 ntUSD swap by ${data.name}, from its own account, reverts with ${data.reason.split("(")[0]}. This is a dry run (eth_call): nothing is sent.`
                : `The dry run did not revert: ${data.reason}.`}
            </dd>
            {data.recordedTx && (
              <>
                <dt>Recorded on Sepolia</dt>
                <dd>
                  The same swap, sent and refused: <a href={`${explorer}/tx/${data.recordedTx}`}>{short(data.recordedTx, 6)}</a>
                </dd>
              </>
            )}
          </dl>
        </div>
      ) : (
        <p className="notice">Running the dry run on Sepolia…</p>
      )}
    </section>
  );
}
