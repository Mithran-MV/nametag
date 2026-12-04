import { useEffect, type ReactNode } from "react";

import { useLive } from "../data.tsx";
import { Link } from "../router.tsx";
import { Logo, SiteFooter } from "../Shell.tsx";
import { WalletProvider } from "../walletContext.tsx";
import { LiveView } from "./LiveView.tsx";
import { NameTagFlow } from "./NameTagFlow.tsx";
import { SwapPanel } from "./SwapPanel.tsx";
import { AgentsView, McpView } from "./Views.tsx";
import { NetworkPill, WalletButton, WalletPickerProvider } from "./WalletButton.tsx";

const VIEWS: { to: string; label: string; title: string; view: () => ReactNode }[] = [
  { to: "/app", label: "Swap", title: "Swap", view: () => <SwapPanel /> },
  { to: "/app/name", label: "Name tag", title: "Get a name tag", view: () => <NameTagFlow /> },
  { to: "/app/live", label: "Live", title: "Live", view: () => <LiveView /> },
  { to: "/app/agents", label: "Agents", title: "Agents", view: () => <AgentsView /> },
  { to: "/app/mcp", label: "MCP", title: "For agents", view: () => <McpView /> },
];

/**
 * The app at /app: its own chunk, so the landing page loads without the wallet code. Swap, Name tag, Live,
 * Agents and MCP share one top bar with the network and the wallet.
 */
export default function AppRoot({ path }: { path: string }) {
  const view = VIEWS.find((v) => v.to === path) ?? VIEWS[0];
  useEffect(() => {
    document.title = `${view.title} · Nametag`;
  }, [view.title]);
  return (
    <WalletProvider>
      <WalletPickerProvider>
        <AppShell path={view.to}>{view.view()}</AppShell>
      </WalletPickerProvider>
    </WalletProvider>
  );
}

function AppShell({ path, children }: { path: string; children: ReactNode }) {
  const { status } = useLive();
  return (
    <div className="app">
      <header className="app-bar">
        <div className="app-bar-row">
          <Logo />
          <nav className="app-tabs" aria-label="App">
            {VIEWS.map((t) => (
              <Link key={t.to} to={t.to} className="app-tab" aria-current={path === t.to ? "page" : undefined}>
                {t.label}
              </Link>
            ))}
            <Link to="/play" className="app-tab">
              Village
            </Link>
          </nav>
          <div className="app-bar-end">
            <NetworkPill />
            <WalletButton />
          </div>
        </div>
      </header>
      <main className="app-main">{children}</main>
      <SiteFooter status={status} compact />
    </div>
  );
}
