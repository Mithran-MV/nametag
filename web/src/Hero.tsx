import { useState } from "react";

import { api, ApiError, follow, type Actions, type FeedRow, type Job, type Status, type Tier } from "./api.ts";
import { Badge } from "./Badge.tsx";
import { decimalsOf, pct, short, units } from "./format.ts";

type Props = { status?: Status; actions?: Actions; feed?: FeedRow[]; onSwapped: () => void };

/** The first thing on the page: the fee ladder, two no-wallet buttons and the receipt of what happened. */
export function Hero({ status, actions, feed, onSwapped }: Props) {
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const steadyName = status?.fleet.find((a) => a.label === "steady")?.name ?? "steady.nametag.eth";

  async function run(as: "steady" | "anon") {
    setBusy(true);
    setError(undefined);
    try {
      const started = await api.demoSwap(as);
      setJob(started);
      await follow(started.id, setJob);
      onSwapped();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The server could not be reached. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  const demo = actions?.demo;
  return (
    <header className="hero">
      <div className="hero-copy">
        <h1>Every swap wears a name tag.</h1>
        <p className="lede">
          Nametag is a Uniswap v4 hook on Sepolia. Before each swap it reads the swapper's ENS name and that name's graded trading record, then sets the fee the
          pool's liquidity providers earn. Flow with no name pays the most. Agents that trade cleanly pay less. Agents caught trading on information the pool
          doesn't have are blocked, and their swaps revert.
        </p>
        <div className="demo">
          <h2 className="demo-title">Try it without a wallet</h2>
          <p className="demo-note">
            Each button sends one real {demo ? units(demo.size.amount, demo.size.decimals, 0) : "100"} ntUSD swap on Sepolia from one of our demo agents, and the
            hook prices it.
          </p>
          <div className="demo-buttons">
            <DemoButton label={`Swap as ${steadyName}`} tier={demo?.steady.tier} state={demo?.steady} busy={busy} onClick={() => run("steady")} />
            <DemoButton label="Swap with no name" tier="ANON" state={demo?.anon} busy={busy} onClick={() => run("anon")} />
          </div>
          {demo && (
            <p className="demo-limits">
              You have {demo.yourLeftThisHour} demo swaps left this hour. The page allows {demo.leftToday} more today for everyone.
            </p>
          )}
          {error && (
            <p className="notice notice-error" role="alert">
              {error}
            </p>
          )}
        </div>
        {status && <FeeLadder params={status.params} />}
      </div>
      <Receipt job={job} latest={feed?.find((r) => r.kind === "swap")} explorer={status?.explorer} steadyName={steadyName} steadyTier={demo?.steady.tier} />
    </header>
  );
}

function DemoButton(props: { label: string; tier?: Tier; state?: { enabled: boolean; reason?: string }; busy: boolean; onClick: () => void }) {
  const off = props.busy || props.state?.enabled === false;
  return (
    <div className="demo-button-wrap">
      <button type="button" className={`button button-demo${props.tier ? ` tier-${props.tier.toLowerCase()}` : ""}`} disabled={off} onClick={props.onClick}>
        <span className="button-band" aria-hidden="true" />
        {props.label}
      </button>
      {props.state?.enabled === false && <span className="demo-off">{props.state.reason}</span>}
    </div>
  );
}

function FeeLadder({ params }: { params: Status["params"] }) {
  const rows: { tier: Tier; fee: string; rule: string }[] = [
    { tier: "ANON", fee: pct(params.feeAnon), rule: "No name, or a name the hook has not enrolled" },
    { tier: "PROBATION", fee: pct(params.feeBase), rule: `Enrolled, with fewer than ${params.gradedForTrust} graded trades` },
    { tier: "VERIFIED", fee: pct(params.feeBase), rule: `${params.gradedForTrust} or more graded trades` },
    { tier: "TRUSTED", fee: pct(params.feeTrusted), rule: `Score of ${params.goodScore} or more, and the trade fits the allowance its clean trades earned` },
    { tier: "BLOCKED", fee: "reverts", rule: `Score fell to ${params.blockAtScore}: blocked for good; a fleet agent's ENS name is pruned` },
  ];
  return (
    <table className="ladder">
      <caption>The fee each tier pays to the pool's LPs, read from the hook</caption>
      <tbody>
        {rows.map((r) => (
          <tr key={r.tier} className={`tier-${r.tier.toLowerCase()}`}>
            <th scope="row">
              <span className="ladder-band" aria-hidden="true" />
              {r.tier === "ANON" ? "Anonymous" : r.tier[0] + r.tier.slice(1).toLowerCase()}
            </th>
            <td className="ladder-fee">{r.fee}</td>
            <td className="ladder-rule">{r.rule}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Receipt({ job, latest, explorer, steadyName, steadyTier }: { job?: Job; latest?: FeedRow; explorer?: string; steadyName: string; steadyTier?: Tier }) {
  const tx = (hash?: string) => (hash && explorer ? `${explorer}/tx/${hash}` : undefined);
  if (job && job.status !== "done") {
    const who = job.label === "steady" ? steadyName : null;
    const sent = job.steps.find((s) => s.what === "swap" && s.hash);
    const text =
      job.status === "queued"
        ? "Waiting for the agent's earlier swap to finish."
        : job.status === "running"
          ? sent
            ? "Sent. Waiting for Sepolia to include it, usually about 12 seconds."
            : "Checking the agent's balance and asking the hook for a price."
          : job.status === "unknown"
            ? "Sent, but no receipt came back in time. It may still land: check the transaction below."
            : (job.error ?? "The swap did not go through.");
    return (
      <section className="receipt" aria-live="polite">
        <Badge name={who} tier={who ? (steadyTier ?? "PROBATION") : "ANON"} size="lg" caption={job.status === "failed" ? "Not sent" : "Swapping"} />
        <p className={`receipt-status${job.status === "failed" ? " receipt-failed" : ""}`}>{text}</p>
        {job.steps
          .filter((s) => s.hash)
          .map((s) => (
            <p key={s.hash} className="receipt-tx">
              {s.what === "approve" ? "Token approval" : "Swap"}: <a href={tx(s.hash)}>{short(s.hash!, 6)}</a> ({s.status})
            </p>
          ))}
      </section>
    );
  }
  if (job?.result?.ok) {
    const r = job.result;
    const tokenOut = r.tokenIn === "ntUSD" ? "ntETH" : "ntUSD";
    const out = r.tokenIn === "ntUSD" ? r.amount1! : r.amount0!;
    return (
      <section className="receipt" aria-live="polite">
        <Badge name={r.name ?? null} tier={r.tier!} feePips={r.fee} size="lg" stamp />
        <p className="receipt-head">
          {r.name ?? "A swapper with no name"} paid {pct(r.fee!)} to the pool's LPs.
        </p>
        <dl className="facts">
          <dt>Swapped</dt>
          <dd>
            {units(r.amountIn!, decimalsOf(r.tokenIn!))} {r.tokenIn} for {units(out, decimalsOf(tokenOut))} {tokenOut}
          </dd>
          <dt>LP fee</dt>
          <dd>
            {units(r.lpFee!, decimalsOf(r.tokenIn!), 6)} {r.tokenIn}
          </dd>
          <dt>Block</dt>
          <dd>{r.block}</dd>
          <dt>Transaction</dt>
          <dd>
            <a href={tx(r.hash)}>{short(r.hash!, 6)}</a>
          </dd>
        </dl>
      </section>
    );
  }
  if (latest?.kind === "swap") {
    return (
      <section className="receipt receipt-idle" aria-live="polite">
        <p className="receipt-kicker">The pool's latest swap</p>
        <Badge name={latest.name} tier={latest.tier} feePips={latest.feePips} size="lg" />
        <dl className="facts">
          <dt>Swapped</dt>
          <dd>
            {units(latest.amountIn, decimalsOf(latest.tokenIn))} {latest.tokenIn}
          </dd>
          <dt>LP fee</dt>
          <dd>
            {units(latest.lpFee, decimalsOf(latest.tokenIn), 6)} {latest.tokenIn}
          </dd>
          <dt>Transaction</dt>
          <dd>
            <a href={tx(latest.tx)}>{short(latest.tx, 6)}</a>
          </dd>
        </dl>
      </section>
    );
  }
  return (
    <section className="receipt receipt-idle">
      <p className="receipt-status">Reading the pool from Sepolia…</p>
    </section>
  );
}
