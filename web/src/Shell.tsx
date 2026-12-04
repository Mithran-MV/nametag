import type { Status } from "./api.ts";
import { explorerOf } from "./data.tsx";
import { Link } from "./router.tsx";

const REPO = "https://github.com/Mithran-MV/nametag";

/** The wordmark: a tiny name-tag sticker and the name. `tone` picks the colours for a red or a light background. */
export function Logo({ tone = "light" }: { tone?: "light" | "red" }) {
  return (
    <Link to="/" className={`logo logo-${tone}`} aria-label="Nametag home">
      <span className="logo-mark" aria-hidden="true">
        <span className="logo-mark-band" />
      </span>
      <span className="logo-word">nametag</span>
    </Link>
  );
}

/** Contracts, stand-ins and source: the same on the landing page and in the app. */
export function SiteFooter({ status, compact = false }: { status?: Status; compact?: boolean }) {
  const e = explorerOf(status);
  const c = status?.contracts;
  const rows: [string, string | undefined][] = [
    ["Nametag hook", c?.hook],
    ["PoolManager (Uniswap v4)", c?.poolManager],
    ["Swap router (PoolSwapTest)", c?.poolSwapTest],
    ["ntUSD", c?.ntUSD],
    ["ntETH", c?.ntETH],
    ["ERC-8004 Identity Registry", c?.identityRegistry],
  ];
  return (
    <footer className={`site-footer${compact ? " is-compact" : ""}`}>
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <Logo tone="red" />
          <p>A Uniswap v4 hook on Sepolia that prices each swap by the swapper's ENS name and its graded record.</p>
          <p>
            <a href={REPO}>Source on GitHub</a>
          </p>
        </div>
        <div>
          <h2>Contracts on Sepolia</h2>
          <ul className="site-footer-contracts">
            {rows.map(([label, a]) => (
              <li key={label}>
                <span>{label}</span>
                {a ? (
                  <a href={`${e}/address/${a}`} className="mono">
                    {a.slice(0, 8)}…{a.slice(-6)}
                  </a>
                ) : (
                  <span className="mono">…</span>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2>What is a stand-in</h2>
          <ul className="site-footer-notes">
            <li>ntUSD and ntETH are test tokens with a free faucet.</li>
            <li>
              steady, sniper, steady-2, the no-name trader and the mover are our own demo agents. The mover moves the price on purpose so the hook has toxic flow to
              catch.
            </li>
            <li>
              Everything else is real: the hook, the pool, the ENS names and the ERC-8004 entries. The numbers about the pool, the agents and their fees are read from
              Sepolia; only the usage limits are the page server's own.
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
