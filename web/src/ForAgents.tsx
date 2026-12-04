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
        <h2 id="agents-title">Ask before you trade</h2>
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
