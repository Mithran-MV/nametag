import { useState, type FormEvent } from "react";

import { api, type FeedRow, type Status, type Tier } from "../api.ts";
import { Badge, TierChip } from "../Badge.tsx";
import { explorerOf, useLive } from "../data.tsx";
import { DemoSwap } from "../DemoSwap.tsx";
import { ago, decimalsOf, label, pct, short, units } from "../format.ts";
import { Link, navigate } from "../router.tsx";
import { Logo, SiteFooter } from "../Shell.tsx";
import { usePoll } from "../usePoll.ts";
import { Door } from "./Door.tsx";

const REPO = "https://github.com/Mithran-MV/nametag";

export function Landing() {
  const { status, feed, statusError } = useLive();
  const refusal = usePoll(api.refusal, 60_000);
  return (
    <div className="landing">
      <header className="lp-hero">
        <nav className="lp-nav" aria-label="Main">
          <Logo tone="red" />
          <div className="lp-nav-links">
            <Link to="/play">The village</Link>
            <a href="#how">How it works</a>
            <a href="#live">Live</a>
            <a href="#agents">For agents</a>
            <a href={REPO}>GitHub</a>
          </div>
          <Link to="/app" className="button button-ink">
            Launch app
          </Link>
        </nav>
        <div className="lp-hero-grid">
          <div className="lp-hero-copy">
            <h1>Every swap wears a name tag.</h1>
            <ul className="lp-rules">
              <li>
                <strong>Strangers pay {status ? pct(status.params.feeAnon) : "1.00%"}.</strong>
              </li>
              <li>
                <strong>Regulars pay as little as {status ? pct(status.params.feeTrusted) : "0.05%"}.</strong>
              </li>
              <li>
                <strong>Front-runners lose their name tag.</strong>
              </li>
            </ul>
            <p className="lp-lede">
              Nametag is a Uniswap v4 hook. An agent enrolls once with its ENS name and its ERC-8004 entry. From then on, each swap it makes under that name is priced
              by the record the pool has graded for it, and the fee goes to the pool's liquidity providers.
            </p>
            <div className="lp-cta">
              <Link to="/app" className="button button-ink button-lg">
                Launch app
              </Link>
              <a href="#try" className="button button-on-red button-lg">
                Try it with no wallet
              </a>
            </div>
          </div>
          <Door rows={feed?.rows} status={status} refusalName={refusal.data?.name} refusalTx={refusal.data?.recordedTx} />
        </div>
        <LiveStrip status={status} feed={feed} error={statusError} />
      </header>

      <main>
        <Policy status={status} />
        <TryIt />
        <GetATag status={status} />
        <TurnedAway status={status} refusal={refusal.data} />
        <LiveAtTheDoor status={status} rows={feed?.rows} />
        <AgentsTeaser status={status} />
      </main>
      <SiteFooter status={status} />
    </div>
  );
}

function LiveStrip({ status, feed, error }: { status?: Status; feed?: { counts: { swaps: number; blocked: number } }; error?: string }) {
  if (error && !status) return <p className="lp-strip">The page's server is not answering right now. The contracts are still on Sepolia.</p>;
  const pos = status?.pool.seededPosition;
  return (
    <p className="lp-strip" aria-live="off">
      <span className="live-dot" aria-hidden="true" />
      <span>Live on Sepolia</span>
      {status && <span>block {Number(status.head).toLocaleString("en-US")}</span>}
      {feed && <span>{feed.counts.swaps} swaps priced</span>}
      {pos && <span>{units(pos.feesNtUSD, 6, 2)} ntUSD earned by LPs</span>}
      {feed && <span>{feed.counts.blocked} {feed.counts.blocked === 1 ? "agent" : "agents"} turned away</span>}
    </p>
  );
}

/* ------------------------------------------------------------ the door policy */

type Guest = { key: string; who: string; tier: Tier; fee: (p: Status["params"]) => number | null; story: (p: Status["params"]) => string };

const GUESTS: Guest[] = [
  {
    key: "stranger",
    who: "No name",
    tier: "ANON",
    fee: (p) => p.feeAnon,
    story: () =>
      "Any wallet without an enrolled ENS name. The pool can't tell an informed trader from anyone else, so unknown flow pays the most, and the LPs keep it.",
  },
  {
    key: "newcomer",
    who: "New name",
    tier: "PROBATION",
    fee: (p) => p.feeBase,
    story: (p) =>
      `An ENS name linked both ways to its ERC-8004 agent entry and enrolled at the hook. It pays the base rate while its first ${p.gradedForTrust} trades are graded.`,
  },
  {
    key: "regular",
    who: "Regular",
    tier: "TRUSTED",
    fee: (p) => p.feeTrusted,
    story: (p) =>
      `A name whose trades kept turning out harmless to the LPs: a score of ${p.goodScore} or more. It pays the least, up to an allowance its clean trades earned.`,
  },
  {
    key: "frontrunner",
    who: "Front-runner",
    tier: "BLOCKED",
    fee: () => null,
    story: (p) =>
      `A name whose trades kept beating the pool to price moves, so its score fell to ${p.blockAtScore}. It is blocked for good: every swap under that name reverts, the account can only trade as a stranger, and a fleet agent's ENS records are pruned.`,
  },
];

function Policy({ status }: { status?: Status }) {
  const [pick, setPick] = useState(0);
  const g = GUESTS[pick];
  const p = status?.params;
  const fee = p ? g.fee(p) : null;
  return (
    <section id="how" className="lp-section lp-policy" aria-labelledby="policy-title">
      <div className="lp-head">
        <h2 id="policy-title">The door policy</h2>
        <p>The hook prices who is trading, not just how much. Pick a guest.</p>
      </div>
      <div className="policy">
        <div className="policy-left">
          <div className="policy-picks" role="group" aria-label="Pick a guest">
            {GUESTS.map((x, n) => (
              <button
                key={x.key}
                type="button"
                aria-pressed={n === pick}
                className={`policy-pick tier-${x.tier.toLowerCase()}${n === pick ? " is-on" : ""}`}
                onClick={() => setPick(n)}
              >
                <span className="policy-band" aria-hidden="true" />
                <span className="policy-who">{x.who}</span>
                <span className="policy-fee">{p ? (x.fee(p) === null ? "turned away" : pct(x.fee(p)!)) : "…"}</span>
              </button>
            ))}
          </div>
          {p && (
            <p className="policy-grading">
              How the hook grades: {p.windowBlocks} blocks after each named swap it compares the pool's price with the price the trade got. A trade the LPs lost to by
              more than {(p.thetaBps / 100).toFixed(2)}% is graded toxic ({p.penalty > 0 ? "−" : ""}
              {p.penalty} to the score); anything else is clean (+{p.reward}).
            </p>
          )}
        </div>
        <div className="policy-card" aria-live="polite" key={g.key}>
          <div className={`policy-stamp tier-${g.tier.toLowerCase()}`}>{fee === null ? "DENIED" : pct(fee)}</div>
          <p className="policy-story">{p ? g.story(p) : "Reading the hook's parameters from Sepolia…"}</p>
          <p className="policy-math">
            {fee === null
              ? "That name, account and agent id can never enroll again. Without a name, the account pays the stranger's fee like anyone else."
              : `On a 100 ntUSD swap, ${((100 * fee) / 1_000_000).toFixed(2)} ntUSD goes to the pool's liquidity providers.`}
          </p>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ try it */

function TryIt() {
  return (
    <section id="try" className="lp-section lp-try" aria-labelledby="try-title">
      <div className="lp-try-grid">
        <div className="lp-head">
          <h2 id="try-title">Try it with no wallet</h2>
          <p>Send a real swap through the hook from one of our demo agents and watch what it pays. Same pool, same hook, two different name tags.</p>
        </div>
        <DemoSwap showEmpty />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ your own tag */

function GetATag({ status }: { status?: Status }) {
  const [input, setInput] = useState("");
  const parent = status?.parent ?? "nametag.eth";
  const clean = input.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
  function go(e: FormEvent) {
    e.preventDefault();
    navigate(clean.length >= 3 ? `/app/name?label=${encodeURIComponent(clean)}` : "/app/name");
  }
  const steps = [
    { what: "Claim a name", std: "ENS", line: `yourname.${parent}, on a resolver that belongs to your wallet.` },
    { what: "Register as an agent", std: "ERC-8004", line: "Your wallet creates an agent entry that names your ENS name." },
    { what: "Link the two", std: "ENSIP-25", line: "One text record on your name points back at the entry." },
    { what: "Enroll at the door", std: "the hook", line: "The hook checks all four links on chain, then prices you by your own record." },
  ];
  return (
    <section className="lp-section lp-tag" aria-labelledby="tag-title">
      <div className="lp-tag-grid">
        <div>
          <div className="lp-head">
            <h2 id="tag-title">Get a name tag of your own</h2>
            <p>Four steps from your own wallet on Sepolia. Test tokens and gas are free from the app.</p>
          </div>
          <ol className="lp-steps">
            {steps.map((s, n) => (
              <li key={s.what}>
                <span className="lp-step-n" aria-hidden="true">
                  {n + 1}
                </span>
                <div>
                  <h3>
                    {s.what} <span className="lp-std">{s.std}</span>
                  </h3>
                  <p>{s.line}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <form className="lp-tag-try" onSubmit={go}>
          <div className={`tag tag-xl tier-${clean ? "probation" : "anon"}`}>
            <div className="tag-band">
              <span className="tag-hello">Hello</span>
              <span className="tag-my">my name is</span>
            </div>
            <div className="tag-body">
              <span className={`tag-name${clean ? "" : " tag-noname"}`}>{clean || "your name"}</span>
              <span className="tag-full">
                {clean || "yourname"}.{parent}
              </span>
            </div>
          </div>
          <label className="field">
            <span>Try a name</span>
            <span className="name-input">
              <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="your-agent" maxLength={24} spellCheck={false} autoComplete="off" />
              <span className="name-suffix">.{parent}</span>
            </span>
          </label>
          <button type="submit" className="button button-red button-lg">
            {clean.length >= 3 ? `Claim ${clean}.${parent}` : "Get a name tag"}
          </button>
        </form>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ the refusal */

function TurnedAway({ status, refusal }: { status?: Status; refusal?: { name: string; refused: boolean; reason: string; recordedTx: string | null } }) {
  const explorer = explorerOf(status);
  const name = refusal?.name ?? status?.fleet.find((a) => a.label === "sniper")?.name ?? "sniper.nametag.eth";
  return (
    <section className="lp-section lp-denied" aria-labelledby="denied-title">
      <div className="lp-denied-grid">
        <Badge name={name} tier="BLOCKED" size="lg" stamp />
        <div>
          <h2 id="denied-title">Turned away, on chain</h2>
          <p className="lp-denied-lede">
            {label(name)} traded one block before a big price move, twice. The hook graded both trades toxic, blocked the name for good, and the keeper pruned its
            ENS records. Under that name, its swaps now revert.
          </p>
          <dl className="lp-denied-facts">
            <div>
              <dt>Checked {refusal ? "just now" : "…"}</dt>
              <dd>
                {refusal
                  ? refusal.refused
                    ? `A 100 ntUSD swap by ${label(name)} reverts with ${refusal.reason.split("(")[0]}. A dry run: nothing is sent.`
                    : `The dry run did not revert: ${refusal.reason}.`
                  : "Running a dry run of its swap on Sepolia…"}
              </dd>
            </div>
            {refusal?.recordedTx && (
              <div>
                <dt>On the record</dt>
                <dd>
                  <a href={`${explorer}/tx/${refusal.recordedTx}`}>The same swap, sent and refused: {short(refusal.recordedTx, 6)}</a>
                </dd>
              </div>
            )}
          </dl>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ live */

function LiveAtTheDoor({ status, rows }: { status?: Status; rows?: FeedRow[] }) {
  const explorer = explorerOf(status);
  const recent = varied(rows ?? [], 6);
  return (
    <section id="live" className="lp-section lp-live" aria-labelledby="live-title">
      <div className="lp-head lp-head-row">
        <div>
          <h2 id="live-title">Live at the door</h2>
          <p>The latest events from the hook on Sepolia.</p>
        </div>
        <Link to="/app/live" className="button button-quiet">
          Open the full feed
        </Link>
      </div>
      {recent.length === 0 ? (
        <ul className="lp-events" aria-busy="true">
          {[0, 1, 2].map((n) => (
            <li key={n} className="skeleton" />
          ))}
        </ul>
      ) : (
        <ul className="lp-events">
          {recent.map((r) => (
            <li key={`${r.tx}:${r.logIndex}`}>
              <span className={`lp-ev-name${r.name ? "" : " is-anon"}`}>{r.name ? label(r.name) : "no name"}</span>
              <span className="lp-ev-what">{eventLine(r)}</span>
              <span className="lp-ev-tier">{r.kind === "swap" ? <TierChip tier={r.tier} feePips={r.feePips} /> : r.kind === "blocked" ? <TierChip tier="BLOCKED" /> : null}</span>
              <a className="lp-ev-tx" href={`${explorer}/tx/${r.tx}`}>
                {ago(r.time) || short(r.tx, 4)}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The newest events, one per name first so the list shows the range of guests, then the rest by time. */
function varied(rows: FeedRow[], n: number): FeedRow[] {
  const events = rows.filter((r) => (r.kind === "swap" || r.kind === "blocked" || r.kind === "enrolled") && !r.name?.startsWith("e2e-"));
  const seen = new Set<string>();
  const first = events.filter((r) => {
    const key = `${r.name ?? "-"}:${r.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const picked = new Set(first.slice(0, n));
  for (const r of events) {
    if (picked.size >= n) break;
    picked.add(r);
  }
  return events.filter((r) => picked.has(r));
}

function eventLine(r: FeedRow): string {
  if (r.kind === "swap") return `swapped ${units(r.amountIn, decimalsOf(r.tokenIn), 2)} ${r.tokenIn}; LPs earned ${units(r.lpFee, decimalsOf(r.tokenIn), 4)} ${r.tokenIn}`;
  if (r.kind === "blocked") return "blocked: its swaps now revert";
  if (r.kind === "enrolled") return `enrolled as ERC-8004 agent ${r.agentId}`;
  return "";
}

/* ------------------------------------------------------------ agents */

function AgentsTeaser({ status }: { status?: Status }) {
  const origin = typeof location === "undefined" ? "https://nametag.hacklabs.in" : location.origin;
  const name = status?.fleet.find((a) => a.label === "steady")?.name ?? "steady.nametag.eth";
  return (
    <section id="agents" className="lp-section lp-agents" aria-labelledby="agents-title">
      <div className="lp-agents-grid">
        <div className="lp-head">
          <h2 id="agents-title">Agents ask before they trade</h2>
          <p>
            Each live fleet agent's ENS name carries an <code>agent-endpoint[mcp]</code> record pointing here. Two read-only tools answer from Sepolia at call time:
            what a name's record is, and what fee it would pay right now.
          </p>
          <Link to="/app/mcp" className="button button-quiet">
            Call it from the app
          </Link>
        </div>
        <pre className="code lp-code" tabIndex={0}>
          <code>
            {`POST ${origin}/mcp
{
  "method": "tools/call",
  "params": {
    "name": "quote_fee",
    "arguments": { "name": "${name}", "amount0": "100000000" }
  }
}`}
          </code>
        </pre>
      </div>
    </section>
  );
}
