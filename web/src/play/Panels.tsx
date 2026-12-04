import { LiveView } from "../app/LiveView.tsx";
import { NameTagFlow } from "../app/NameTagFlow.tsx";
import { faucetLine, JobSteps, useFaucet } from "../app/parts.tsx";
import { SwapPanel } from "../app/SwapPanel.tsx";
import { AgentsView, McpView } from "../app/Views.tsx";
import { useConnect } from "../app/WalletButton.tsx";
import { useLive } from "../data.tsx";
import { DemoSwap } from "../DemoSwap.tsx";
import { RefusalCheck } from "../Fleet.tsx";
import { units } from "../format.ts";
import { useWallet } from "../walletContext.tsx";
import type { PanelId } from "./talk.ts";

/** Each panel's title in the town. The panels themselves are the classic app's, with the same transactions. */
export const PANEL_TITLE: Record<PanelId, string> = {
  swap: "The gate: trade",
  nametag: "The name-tag shop",
  bank: "The bank",
  demo: "The trading cart",
  live: "The notice board",
  agents: "The hall of records",
  mcp: "The oracle",
  refusal: "The lock-up",
};

export function Panel({ id, onDemoSent }: { id: PanelId; onDemoSent: (hashes: string[]) => void }) {
  const { status } = useLive();
  switch (id) {
    case "swap":
      return <SwapPanel />;
    case "nametag":
      return <NameTagFlow />;
    case "bank":
      return <BankPanel />;
    case "live":
      return <LiveView />;
    case "agents":
      return <AgentsView />;
    case "mcp":
      return <McpView />;
    case "refusal":
      return (
        <div className="view">
          <RefusalCheck status={status} />
        </div>
      );
    case "demo":
      return (
        <div className="view">
          <div className="view-head">
            <h1>Demo swaps</h1>
            <p>No wallet needed. Each button sends one real swap on Sepolia from one of our demo agents. Then go back to the town and watch it walk up to the gate.</p>
          </div>
          <DemoSwap showEmpty onSent={onDemoSent} />
        </div>
      );
  }
}

/** The faucet, on its own: free test tokens, and a little Sepolia ETH for gas when the wallet is low. */
function BankPanel() {
  const { status } = useLive();
  const w = useWallet();
  const { connectAny } = useConnect();
  const tokens = useFaucet();
  const f = tokens.faucet;

  const action = ((): { label: string; run?: () => void; note?: string } => {
    if (!w.account) return { label: w.wallets.length ? "Connect wallet" : "Connect a wallet", run: connectAny };
    if (f?.enabled === false) return { label: "The bank is closed", note: f.reason };
    if (f?.yourLeftToday === 0) return { label: "Come back tomorrow", note: "You have had today's free test tokens. The bank serves you again 24 hours after your last claim." };
    return { label: tokens.busy ? "Sending…" : "Get free test tokens", run: tokens.busy ? undefined : () => void tokens.run() };
  })();

  return (
    <div className="view">
      <div className="view-head">
        <h1>The bank</h1>
        <p>Everything here is test money on Sepolia: it costs nothing and is worth nothing. {faucetLine(status, f)}</p>
      </div>
      {w.account && w.balances && (
        <dl className="g-bank-balances">
          <div>
            <dt>ntUSD</dt>
            <dd>{units(w.balances.ntUSD, 6, 2)}</dd>
          </div>
          <div>
            <dt>ntETH</dt>
            <dd>{units(w.balances.ntETH, 18, 4)}</dd>
          </div>
          <div>
            <dt>Sepolia ETH</dt>
            <dd>{units(w.balances.eth, 18, 4)}</dd>
          </div>
        </dl>
      )}
      <div className="g-bank-action">
        <button type="button" className="button button-red button-lg" disabled={!action.run} onClick={action.run}>
          {action.label}
        </button>
        {action.note && <p className="g-bank-note">{action.note}</p>}
      </div>
      {tokens.error && (
        <p className="notice notice-error" role="alert">
          {tokens.error}
        </p>
      )}
      {tokens.job && <JobSteps job={tokens.job} />}
    </div>
  );
}
