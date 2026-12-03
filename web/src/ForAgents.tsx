import { useState } from "react";

import type { Status } from "./api.ts";

/** The MCP endpoint, with a live call an agent would make before it trades. */
export function ForAgents({ status }: { status?: Status }) {
  const [answer, setAnswer] = useState<string>();
  const [busy, setBusy] = useState(false);
  const origin = typeof location === "undefined" ? "" : location.origin;
  const name = status?.fleet.find((a) => a.label === "steady")?.name ?? "steady.nametag.eth";
  const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "quote_fee", arguments: { name, amount0: "100000000" } } };
  const curl = `curl -s ${origin}/mcp \\
  -H 'content-type: application/json' \\
  -H 'accept: application/json, text/event-stream' \\
  -d '${JSON.stringify(body)}'`;

  async function ask() {
    setBusy(true);
    try {
      const res = await fetch("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });
      const json = (await res.json()) as { result?: { content?: { text?: string }[] }; error?: { message?: string } };
      const text = json.result?.content?.[0]?.text;
      setAnswer(text ? JSON.stringify(JSON.parse(text), null, 2) : (json.error?.message ?? `HTTP ${res.status}`));
    } catch {
      setAnswer("The endpoint could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section" aria-labelledby="agents-title">
      <div className="section-head">
        <h2 id="agents-title">For agents: ask before you trade</h2>
        <p>
          Every active fleet agent's ENS record <code>agent-endpoint[mcp]</code> points to this MCP endpoint (Streamable HTTP). It has two read-only tools, and both answer
          from Sepolia at call time:
        </p>
      </div>
      <dl className="tools">
        <dt>
          <code>get_agent(name)</code>
        </dt>
        <dd>The name's records, its standing in the hook and the fee it would pay now for 100 ntUSD.</dd>
        <dt>
          <code>quote_fee(name, amount0)</code>
        </dt>
        <dd>The fee for a trade of amount0 ntUSD base units (6 decimals). A blocked name answers BLOCKED: its swap would revert.</dd>
      </dl>
      <pre className="code" tabIndex={0}>
        <code>{curl}</code>
      </pre>
      <button type="button" className="button" disabled={busy} onClick={ask}>
        Ask for {name}'s fee
      </button>
      {answer && (
        <pre className="code code-answer" tabIndex={0} aria-live="polite">
          <code>{answer}</code>
        </pre>
      )}
    </section>
  );
}

export function Footer({ status }: { status?: Status }) {
  const e = status?.explorer ?? "https://sepolia.etherscan.io";
  const c = status?.contracts;
  const link = (label: string, a?: string) =>
    a ? (
      <li key={label}>
        {label}: <a href={`${e}/address/${a}`}>{a}</a>
      </li>
    ) : null;
  return (
    <footer className="footer">
      <div className="footer-col">
        <h2>Contracts on Sepolia</h2>
        <ul>
          {link("Nametag hook", c?.hook)}
          {link("PoolManager (Uniswap v4)", c?.poolManager)}
          {link("Swap router (PoolSwapTest)", c?.poolSwapTest)}
          {link("ntUSD", c?.ntUSD)}
          {link("ntETH", c?.ntETH)}
          {link("ERC-8004 Identity Registry", c?.identityRegistry)}
          {c && <li>Pool id: <span className="mono-break">{c.poolId}</span></li>}
        </ul>
      </div>
      <div className="footer-col">
        <h2>What is a stand-in here</h2>
        <ul>
          <li>ntUSD and ntETH are test tokens with a public faucet.</li>
          <li>steady, sniper, steady-2, the no-name trader and the mover account are our own demo agents. The mover moves the price on purpose so the hook has toxic flow to catch.</li>
          <li>Everything else is real: the hook, the pool, the ENS names and the ERC-8004 entries. Every number about the pool, the agents and their fees is read from Sepolia when you load it; only the page's own usage limits are counted by its server.</li>
        </ul>
        <p>
          <a href="https://github.com/Mithran-MV/nametag">Source on GitHub</a>
        </p>
      </div>
    </footer>
  );
}
