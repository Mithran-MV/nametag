import { useState } from "react";

import { api, ApiError, follow, type Job, type Step } from "../api.ts";
import { explorerOf, useLive } from "../data.tsx";
import { short, units } from "../format.ts";
import { errorText, useWallet } from "../walletContext.tsx";

const WORD: Record<Step["status"], string> = { sent: "sent", ok: "done", reverted: "failed", unknown: "no receipt yet", skipped: "skipped" };

/** A server job's steps as a checklist, each with its transaction. */
export function JobSteps({ job }: { job: Job }) {
  const { status } = useLive();
  const explorer = explorerOf(status);
  return (
    <ul className="job-steps" aria-live="polite">
      {job.steps.map((s, i) => (
        <li key={i} className={`job-step is-${s.status}`}>
          <span className="job-icon" aria-hidden="true" />
          <span className="job-what">
            {s.what}
            {s.note && <span className="job-note"> ({s.note})</span>}
          </span>
          <span className="job-status">{WORD[s.status]}</span>
          {s.hash && (
            <a className="job-tx" href={`${explorer}/tx/${s.hash}`}>
              {short(s.hash, 4)}
            </a>
          )}
        </li>
      ))}
      {(job.status === "running" || job.status === "queued") && (
        <li className="job-step is-working">
          <span className="spinner" aria-hidden="true" />
          <span className="job-what">Working…</span>
        </li>
      )}
      {job.status === "done" && <li className="job-step is-finished">Done.</li>}
      {job.status === "unknown" && <li className="job-step is-unknown">Sent, but no receipt came back in time. It may still land.</li>}
    </ul>
  );
}

/** The free test-token faucet: ntUSD, ntETH, and a little Sepolia ETH for gas when the wallet is low. */
export function useFaucet() {
  const { actions, refresh } = useLive();
  const w = useWallet();
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const faucet = actions?.faucet;

  async function run() {
    if (!w.account) return;
    setBusy(true);
    setError(undefined);
    try {
      const started = await api.faucet(w.account);
      setJob(started);
      const done = await follow(started.id, setJob);
      if (done.status === "failed") throw new Error(done.error ?? "The faucet could not send.");
      w.refreshBalances();
      refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return { faucet, job, error, busy, run };
}

/** One line on what the faucet gives. */
export function faucetLine(status?: { faucetAmount: { ntUSD: string; ntETH: string } }, faucet?: { drip: string; dripBelow: string }): string {
  const tokens = status ? `${units(status.faucetAmount.ntUSD, 6, 0)} ntUSD and ${units(status.faucetAmount.ntETH, 18)} ntETH` : "ntUSD and ntETH";
  const gas = faucet ? `${units(faucet.drip, 18)} Sepolia ETH for gas if you hold less than ${units(faucet.dripBelow, 18)}` : "a little Sepolia ETH for gas";
  return `${tokens}, plus ${gas}. Once a day, free.`;
}
