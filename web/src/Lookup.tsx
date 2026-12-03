import { useEffect, useState, type FormEvent } from "react";

import { api, ApiError, type Agent } from "./api.ts";
import { Badge } from "./Badge.tsx";
import { pct, tierName, units } from "./format.ts";

/** Any ENS name: its records, its standing in the hook, and the fee it would pay now for a size you pick. */
export function Lookup({ names, initial }: { names: string[]; initial: string }) {
  const [input, setInput] = useState(initial);
  const [size, setSize] = useState("100");
  const [agent, setAgent] = useState<Agent>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function look(name: string, usd = size) {
    const amount0 = toBase(usd);
    if (amount0 === null) return setError("Enter a size in ntUSD, such as 100 or 250.5.");
    setBusy(true);
    setError(undefined);
    try {
      setAgent(await api.agent(name, amount0));
    } catch (e) {
      setAgent(undefined);
      setError(e instanceof ApiError ? e.message : "The server could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void look(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  function submit(e: FormEvent) {
    e.preventDefault();
    void look(input.trim());
  }

  return (
    <section className="section" aria-labelledby="lookup-title">
      <div className="section-head">
        <h2 id="lookup-title">Look up a name</h2>
        <p>The hook reads the same things you see here: the name's ENS records, its ERC-8004 agent entry, and its record in the pool.</p>
      </div>
      <form className="lookup-form" onSubmit={submit}>
        <label className="field">
          <span>ENS name</span>
          <input value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} autoComplete="off" placeholder="steady.nametag.eth" />
        </label>
        <label className="field field-size">
          <span>Trade size (ntUSD)</span>
          <input value={size} onChange={(e) => setSize(e.target.value)} inputMode="decimal" />
        </label>
        <button type="submit" className="button" disabled={busy}>
          Look up
        </button>
      </form>
      <div className="picks" role="group" aria-label="Names to try">
        {names.map((n) => (
          <button
            key={n}
            type="button"
            className="button button-quiet button-small"
            onClick={() => {
              setInput(n);
              void look(n);
            }}
          >
            {n}
          </button>
        ))}
      </div>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {agent && <AgentCard agent={agent} />}
    </section>
  );
}

function toBase(usd: string): string | null {
  const m = /^\s*(\d{1,9})(?:\.(\d{1,6}))?\s*$/.exec(usd);
  if (!m) return null;
  const base = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
  return base > 0n ? base.toString() : null;
}

export function AgentCard({ agent }: { agent: Agent }) {
  const h = agent.hook;
  const q = agent.quote;
  const context = parseContext(agent.records["agent-context"]);
  return (
    <div className="agent">
      <Badge name={agent.name} tier={h.blocked ? "BLOCKED" : q.tier} feePips={q.feePips} />
      <div className="agent-facts">
        <p className="agent-quote">
          {h.blocked
            ? `${agent.name} is blocked: any swap naming it reverts.`
            : `A ${units(q.amount0, 6)} ntUSD swap naming ${agent.name} pays ${pct(q.feePips)} now (${tierName[q.tier]}).`}
        </p>
        <dl className="facts">
          <dt>In the hook</dt>
          <dd>
            {h.blocked
              ? `blocked for good (ERC-8004 agent ${h.agentId})`
              : h.enrolled
                ? `enrolled as ERC-8004 agent ${h.agentId}`
                : "not enrolled: it swaps as anonymous"}
          </dd>
          {(h.enrolled || h.blocked) && (
            <>
              <dt>Record</dt>
              <dd>
                score {h.score} after {h.graded} graded trades
              </dd>
              <dt>Trusted allowance</dt>
              <dd>
                {units(h.allowance0, 6, 2)} ntUSD, {units(h.pending0, 6, 2)} waiting to be graded
              </dd>
            </>
          )}
          <dt>addr</dt>
          <dd className="mono-break">{agent.records.addr ?? "none"}</dd>
          <dt>nametag.score</dt>
          <dd>{agent.records["nametag.score"] || "none"}</dd>
          <dt>agent-context</dt>
          <dd>{context ?? (agent.records["agent-context"] || (h.blocked ? "cleared when the agent was blocked" : "none"))}</dd>
        </dl>
      </div>
    </div>
  );
}

function parseContext(raw: string): string | null {
  try {
    const c = JSON.parse(raw) as { role?: string; kind?: string };
    return [c.kind, c.role].filter(Boolean).join(": ") || null;
  } catch {
    return null;
  }
}
