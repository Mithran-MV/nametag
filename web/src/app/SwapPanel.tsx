import { useEffect, useState } from "react";
import { namehash } from "viem";

import { api, type Tier } from "../api.ts";
import { Badge } from "../Badge.tsx";
import { explorerOf, useLive } from "../data.tsx";
import { DemoSwap } from "../DemoSwap.tsx";
import { label, pct, short, tierName, units } from "../format.ts";
import { Link } from "../router.tsx";
import { MAX_SWAP, MIN_SWAP, parseUsd, swapFromWallet, type SwapResult } from "../swap.ts";
import { errorText, useWallet } from "../walletContext.tsx";
import { faucetLine, JobSteps, useFaucet } from "./parts.tsx";
import { useConnect } from "./WalletButton.tsx";

const PRESETS = ["25", "50", "100", "250"];
const GAS_FLOOR = 1_000_000_000_000_000n; // 0.001 Sepolia ETH: below this, a swap with its approval may not cover gas

type Primary = { label: string; run?: () => void; off?: boolean; note?: string };

/** The swap card: an amount, who you swap as, what the hook will charge, and one button that does the next thing. */
export function SwapPanel() {
  const { status, refresh } = useLive();
  const w = useWallet();
  const { connectAny } = useConnect();
  const tokens = useFaucet();
  const [input, setInput] = useState("100");
  const [useName, setUseName] = useState(true);
  const [quote, setQuote] = useState<{ key: string; tier: Tier; feePips: number }>();
  const [phase, setPhase] = useState<string>();
  const [sent, setSent] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<{ r: SwapResult; name: string | null }>();

  const amount = parseUsd(input);
  const enrolled = w.myName?.enrolled ? w.myName : undefined;
  const as = useName && enrolled ? enrolled.name : null;
  const key = `${as}:${amount}`;

  // A named swap's fee depends on the name's record and the size, so ask the hook (through the server's read).
  useEffect(() => {
    if (!as || !amount) return;
    const t = setTimeout(
      () => api.agent(as, amount.toString()).then((a) => setQuote({ key: `${as}:${amount}`, tier: a.hook.blocked ? "BLOCKED" : a.quote.tier, feePips: a.quote.feePips }), () => undefined),
      250,
    );
    return () => clearTimeout(t);
  }, [as, amount]);

  const tier: Tier | undefined = as ? (quote?.key === key ? quote.tier : undefined) : "ANON";
  const fee = as ? (quote?.key === key ? quote.feePips : undefined) : status?.params.feeAnon;
  const inUsd = amount ? Number(amount) / 1e6 : 0;
  const out = fee !== undefined && status && amount ? (inUsd * (1 - fee / 1e6)) / status.pool.usdPerEth : undefined;
  const toLps = fee !== undefined && amount ? (inUsd * fee) / 1e6 : undefined;

  async function guard(what: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await what();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setPhase(undefined);
      setSent(undefined);
    }
  }

  const swap = () =>
    guard(async () => {
      if (!w.account || !status || !amount) return;
      setDone(undefined);
      const r = await swapFromWallet({ account: w.account, clients: w.clients(), status, amount, identity: as ? namehash(as) : undefined, say: setPhase, onSent: setSent });
      setDone({ r, name: as });
      w.refreshBalances();
      refresh();
    });

  const pretty = amount ? units(amount, 6, 6) : input;
  const primary = ((): Primary => {
    if (!w.account) return { label: w.wallets.length ? "Connect wallet" : "Connect a wallet", run: connectAny, off: w.connecting };
    if (!w.onSepolia) return { label: "Switch to Sepolia", run: () => guard(w.switchToSepolia) };
    if (!status || !w.balances) return { label: "Reading your balances…", off: true };
    if (amount === null) return { label: "Enter an amount", off: true };
    if (amount < MIN_SWAP || amount > MAX_SWAP) return { label: "Swap 1 to 1,000 ntUSD", off: true };
    const lowTokens = w.balances.ntUSD < amount;
    const lowGas = w.balances.eth < GAS_FLOOR;
    const f = tokens.faucet;
    // Offer the faucet only while it can still serve this visitor today; past that, low gas is only a warning.
    const usedToday = f?.yourLeftToday === 0;
    if ((lowTokens || lowGas) && f?.enabled !== false && !usedToday) return { label: "Get free test tokens", run: tokens.run, off: tokens.busy, note: faucetLine(status, f) };
    if (lowTokens)
      return {
        label: "Not enough ntUSD",
        off: true,
        note: usedToday ? "You have had today's free test tokens. The faucet serves you again 24 hours after your last claim." : (f?.reason ?? "The faucet is not available right now."),
      };
    if (tier === "BLOCKED") return { label: `${label(as!)} is blocked`, off: true };
    if (fee === undefined) return { label: "Pricing your name…", off: true };
    const note = lowGas ? "Your wallet is low on Sepolia ETH, so the swap may not cover its gas." : undefined;
    return { label: as ? `Swap ${pretty} ntUSD as ${as}` : `Swap ${pretty} ntUSD for ntETH`, run: swap, note };
  })();

  const max = w.balances ? (w.balances.ntUSD < MAX_SWAP ? w.balances.ntUSD : MAX_SWAP) : undefined;
  const explorer = explorerOf(status);

  return (
    <div className="swap-layout">
      <section className="swap-card" aria-labelledby="swap-title">
        <div className="swap-head">
          <h1 id="swap-title">Swap</h1>
          <span className="swap-pair">ntUSD → ntETH on the Nametag pool</span>
        </div>

        <div className="swap-field">
          <label htmlFor="swap-amount" className="swap-field-label">
            You pay
          </label>
          <div className="swap-field-row">
            <input
              id="swap-amount"
              className="swap-amount"
              value={input}
              onChange={(e) => setInput(e.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              aria-describedby="swap-balance"
            />
            <span className="token">
              <span className="token-dot token-usd" aria-hidden="true" />
              ntUSD
            </span>
          </div>
          <div className="swap-field-foot">
            <div className="presets" role="group" aria-label="Amounts">
              {PRESETS.map((p) => (
                <button key={p} type="button" className={`preset${input === p ? " is-on" : ""}`} onClick={() => setInput(p)}>
                  {p}
                </button>
              ))}
            </div>
            <span id="swap-balance" className="swap-balance">
              {w.balances ? (
                <>
                  Balance {units(w.balances.ntUSD, 6, 2)}
                  {max !== undefined && max >= MIN_SWAP && (
                    <button type="button" className="link-button" onClick={() => setInput(units(max, 6, 6).replace(/,/g, ""))}>
                      Max
                    </button>
                  )}
                </>
              ) : (
                "1 to 1,000 ntUSD"
              )}
            </span>
          </div>
        </div>

        <div className="swap-arrow" aria-hidden="true">
          <svg viewBox="0 0 20 20" width="18" height="18">
            <path d="M10 4v12M5 11l5 5 5-5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>

        <div className="swap-field is-out">
          <span className="swap-field-label">You receive, about</span>
          <div className="swap-field-row">
            <output className="swap-amount" htmlFor="swap-amount">
              {out === undefined ? "…" : out.toLocaleString("en-US", { maximumFractionDigits: 6 })}
            </output>
            <span className="token">
              <span className="token-dot token-eth" aria-hidden="true" />
              ntETH
            </span>
          </div>
        </div>

        <div className="swap-as" role="radiogroup" aria-label="Swap as">
          <span className="swap-as-label">Swap as</span>
          <button type="button" role="radio" aria-checked={!as} className={`swap-as-opt tier-anon${!as ? " is-on" : ""}`} onClick={() => setUseName(false)}>
            <span className="chip-dot" aria-hidden="true" />
            No name
          </button>
          {enrolled ? (
            <button type="button" role="radio" aria-checked={!!as} className={`swap-as-opt tier-${(quote?.tier ?? "PROBATION").toLowerCase()}${as ? " is-on" : ""}`} onClick={() => setUseName(true)}>
              <span className="chip-dot" aria-hidden="true" />
              {label(enrolled.name)}
            </button>
          ) : (
            <Link to="/app/name" className="swap-as-opt swap-as-get">
              + Get a name tag
            </Link>
          )}
        </div>

        <dl className="swap-quote">
          <div>
            <dt>Hook fee</dt>
            <dd>
              {fee === undefined || !tier ? "…" : tier === "BLOCKED" ? "Blocked: the swap would revert" : `${pct(fee)} · ${tierName[tier]}`}
            </dd>
          </div>
          <div>
            <dt>To the pool's LPs</dt>
            <dd>{toLps === undefined ? "…" : `${toLps.toLocaleString("en-US", { maximumFractionDigits: 6 })} ntUSD`}</dd>
          </div>
          <div>
            <dt>Price</dt>
            <dd>{status ? `1 ntETH = ${status.pool.usdPerEth.toLocaleString("en-US", { maximumFractionDigits: 2 })} ntUSD` : "…"}</dd>
          </div>
          <div>
            <dt>Price limit</dt>
            <dd>stops at a 2% move</dd>
          </div>
        </dl>

        <button type="button" className="button button-red button-lg button-block" disabled={busy || primary.off || !primary.run} onClick={primary.run}>
          {busy && <span className="spinner" aria-hidden="true" />}
          {busy && phase ? phase : primary.label}
        </button>
        {primary.note && !busy && <p className="swap-note">{primary.note}</p>}
        {busy && sent && (
          <p className="swap-note">
            Sent: <a href={`${explorer}/tx/${sent}`}>{short(sent, 6)} on Etherscan</a>. This page waits for it, however long Sepolia takes.
          </p>
        )}
        {tokens.job && <JobSteps job={tokens.job} />}
        {(error || tokens.error) && (
          <p className="notice notice-error" role="alert">
            {error ?? tokens.error}
          </p>
        )}
        {done && (
          <div className="swap-receipt own-result" aria-live="polite">
            <Badge name={done.name} tier={done.r.tier} feePips={done.r.fee} size="sm" stamp />
            <div className="swap-receipt-text">
              <p className="swap-receipt-head">
                {done.name
                  ? `The hook priced ${done.name} at the ${tierName[done.r.tier].toLowerCase()} tier and charged ${pct(done.r.fee)}.`
                  : `The hook priced you as ${tierName[done.r.tier].toLowerCase()} and charged ${pct(done.r.fee)}.`}
              </p>
              <p>
                You paid {units(done.r.lpFee, 6, 6)} ntUSD to the pool's LPs and received {units(done.r.amountOut, 18)} ntETH.
              </p>
              <a href={`${explorer}/tx/${done.r.hash}`}>See it on Etherscan</a>
            </div>
          </div>
        )}
      </section>

      <aside className="swap-side">
        <YourTag />
        <section className="side-card" aria-labelledby="demo-title">
          <h2 id="demo-title">No wallet? Watch one</h2>
          <p>Send a real swap through the hook from one of our demo agents.</p>
          <DemoSwap compact />
        </section>
      </aside>
    </div>
  );
}

/** The visitor's own name tag with what the hook charges it now, or what one would save them. */
function YourTag() {
  const { status } = useLive();
  const w = useWallet();
  const p = status?.params;
  const n = w.myName?.enrolled ? w.myName : undefined;
  const [standing, setStanding] = useState<{ name: string; tier: Tier; feePips: number }>();

  useEffect(() => {
    if (!n) return;
    api.agent(n.name).then((a) => setStanding({ name: n.name, tier: a.hook.blocked ? "BLOCKED" : a.quote.tier, feePips: a.quote.feePips }), () => undefined);
  }, [n?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const now = n && standing?.name === n.name ? standing : undefined;
  const base = p ? pct(p.feeBase) : "0.30%";
  const low = p ? pct(p.feeTrusted) : "0.05%";
  let line: string;
  if (!n) line = `With no name you pay ${p ? pct(p.feeAnon) : "1.00%"}. A name tag of your own starts at ${base} and drops to ${low} as your trades are graded clean.`;
  else if (now?.tier === "BLOCKED") line = `${label(n.name)} is blocked: the hook reverts every swap that names it.`;
  else if (now?.tier === "TRUSTED") line = `${label(n.name)} is a regular: its swaps pay ${low} up to an allowance its clean trades earned, and ${base} above it.`;
  else line = `Swaps as ${label(n.name)} pay ${base} while its trades are graded. Clean ones move it to ${low}.`;

  return (
    <section className="side-card side-tag" aria-labelledby="tag-title">
      <h2 id="tag-title">Your name tag</h2>
      <Badge name={n?.name ?? null} tier={n ? (now?.tier ?? "PROBATION") : "ANON"} feePips={n ? now?.feePips : undefined} size="sm" caption={n ? undefined : "No name: anonymous"} />
      <p>{line}</p>
      {!n && (
        <Link to="/app/name" className="button button-ink">
          {w.myName ? `Finish ${label(w.myName.name)}` : "Get a name tag"}
        </Link>
      )}
    </section>
  );
}
