import { useState } from "react";

import { api, ApiError, follow, type Job, type Tier } from "./api.ts";
import { Badge } from "./Badge.tsx";
import { explorerOf, steadyNameOf, useLive } from "./data.tsx";
import { decimalsOf, pct, short, units } from "./format.ts";

/**
 * Two buttons that need no wallet: each sends one real swap on Sepolia from one of our demo agents, and the
 * receipt shows what the hook charged. `tone` picks the button style for a red or a light background.
 */
export function DemoSwap({
  tone = "light",
  compact = false,
  showEmpty = false,
  onSent,
}: {
  tone?: "light" | "red";
  compact?: boolean;
  showEmpty?: boolean;
  /**
   * The transactions a demo swap sent, reported as each one gets its hash (so before the chain's event can reach
   * the town, even if the panel was closed), so the town can tell which beat is the visitor's own demo.
   */
  onSent?: (hashes: string[]) => void;
}) {
  const { status, actions, refresh } = useLive();
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const demo = actions?.demo;
  const steady = steadyNameOf(status);

  async function run(as: "steady" | "anon") {
    setBusy(true);
    setError(undefined);
    try {
      const started = await api.demoSwap(as);
      setJob(started);
      const sent = (j: Job) => onSent?.(j.steps.flatMap((s) => (s.hash ? [s.hash] : [])));
      await follow(started.id, (j) => {
        setJob(j);
        sent(j);
      });
      refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The server could not be reached. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`demo demo-${tone}${compact ? " demo-compact" : ""}`}>
      <div className="demo-buttons">
        <DemoButton label="Swap with no name" tier="ANON" off={busy || demo?.anon.enabled === false} reason={demo?.anon.reason} onClick={() => run("anon")} />
        <DemoButton label={`Swap as ${steady}`} tier={demo?.steady.tier ?? "TRUSTED"} off={busy || demo?.steady.enabled === false} reason={demo?.steady.reason} onClick={() => run("steady")} />
      </div>
      <p className="demo-note">
        Each sends one real {demo ? units(demo.size.amount, demo.size.decimals, 0) : "100"} ntUSD swap on Sepolia from our demo agents.
        {demo && ` ${demo.yourLeftThisHour} left for you this hour.`}
      </p>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {job && <DemoReceipt job={job} steady={steady} steadyTier={demo?.steady.tier} explorer={explorerOf(status)} />}
      {!job && showEmpty && (
        <div className="receipt receipt-empty" aria-hidden="true">
          <div className="receipt-ghost" />
          <p>The receipt lands here: the tier the hook gave the swap, the fee it charged, and the transaction on Etherscan.</p>
        </div>
      )}
    </div>
  );
}

function DemoButton({ label, tier, off, reason, onClick }: { label: string; tier: Tier; off: boolean; reason?: string; onClick: () => void }) {
  return (
    <span className="demo-button-wrap">
      <button type="button" className={`button button-demo tier-${tier.toLowerCase()}`} disabled={off} onClick={onClick}>
        <span className="button-band" aria-hidden="true" />
        {label}
      </button>
      {reason && <span className="demo-off">{reason}</span>}
    </span>
  );
}

export function DemoReceipt({ job, steady, steadyTier, explorer }: { job: Job; steady: string; steadyTier?: Tier; explorer: string }) {
  const tx = (hash?: string) => `${explorer}/tx/${hash}`;
  const who = job.label === "steady" ? steady : null;
  if (job.status !== "done" || !job.result?.ok) {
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
    const failed = job.status === "failed";
    return (
      <div className="receipt is-pending" aria-live="polite">
        <Badge name={who} tier={who ? (steadyTier ?? "PROBATION") : "ANON"} size="sm" caption={failed ? "Not sent" : "At the door"} />
        <div className="receipt-text">
          <p className={`receipt-status${failed ? " is-failed" : ""}`}>
            {!failed && <span className="spinner" aria-hidden="true" />}
            {text}
          </p>
          {job.steps
            .filter((s) => s.hash)
            .map((s) => (
              <p key={s.hash} className="receipt-tx">
                {s.what === "approve" ? "Token approval" : "Swap"}: <a href={tx(s.hash)}>{short(s.hash!, 6)}</a> ({s.status})
              </p>
            ))}
        </div>
      </div>
    );
  }
  const r = job.result;
  const tokenOut = r.tokenIn === "ntUSD" ? "ntETH" : "ntUSD";
  const out = r.tokenIn === "ntUSD" ? r.amount1! : r.amount0!;
  return (
    <div className="receipt is-done" aria-live="polite">
      <Badge name={r.name ?? null} tier={r.tier!} feePips={r.fee} size="sm" stamp />
      <div className="receipt-text">
        <p className="receipt-head">
          {r.name ?? "A swapper with no name"} paid {pct(r.fee!)} to the pool's LPs.
        </p>
        <p className="receipt-line">
          {units(r.amountIn!, decimalsOf(r.tokenIn!))} {r.tokenIn} in, {units(out, decimalsOf(tokenOut))} {tokenOut} out. LPs earned {units(r.lpFee!, decimalsOf(r.tokenIn!), 6)}{" "}
          {r.tokenIn}.
        </p>
        <a className="receipt-link" href={tx(r.hash)}>
          See it on Etherscan · block {r.block}
        </a>
      </div>
    </div>
  );
}
