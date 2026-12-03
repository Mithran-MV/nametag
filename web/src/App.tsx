import { lazy, Suspense } from "react";

import { api } from "./api.ts";
import { Feed } from "./Feed.tsx";
import { Fleet, RefusalCheck } from "./Fleet.tsx";
import { ForAgents, Footer } from "./ForAgents.tsx";
import { short } from "./format.ts";
import { Hero } from "./Hero.tsx";
import { Lookup } from "./Lookup.tsx";
import { usePoll } from "./usePoll.ts";

const feed200 = () => api.feed(200);
// The wallet path carries viem's signing code; it loads after the rest of the page.
const OwnWallet = lazy(() => import("./OwnWallet.tsx").then((m) => ({ default: m.OwnWallet })));

export function App() {
  const status = usePoll(api.status, 20_000);
  const feed = usePoll(feed200, 12_000);
  const actions = usePoll(api.actions, 15_000);
  const s = status.data;
  const refresh = () => {
    feed.refresh();
    actions.refresh();
    status.refresh();
  };
  return (
    <>
      <div className="topbar">
        <span className="wordmark">Nametag</span>
        <span className="topbar-meta">
          Live on Sepolia
          {s && (
            <>
              , block {s.head === "0" ? "…" : s.head}, hook{" "}
              <a href={`${s.explorer}/address/${s.contracts.hook}`}>{short(s.contracts.hook)}</a>
            </>
          )}
        </span>
      </div>
      {status.error && !s && (
        <p className="notice notice-error page-error" role="alert">
          The page's server is not answering ({status.error}). The contracts are still on Sepolia; see the links below once it is back.
        </p>
      )}
      <main>
        <Hero status={s} actions={actions.data} feed={feed.data?.rows} onSwapped={refresh} />
        <Feed rows={feed.data?.rows} counts={feed.data?.counts} status={s} ready={feed.data?.ready} />
        <RefusalCheck status={s} />
        <Fleet status={s} actions={actions.data} />
        <Lookup names={s?.fleet.map((a) => a.name) ?? []} initial={s?.fleet[0]?.name ?? "steady.nametag.eth"} />
        <Suspense fallback={<p className="notice">Loading the wallet section…</p>}>
          <OwnWallet status={s} actions={actions.data} />
        </Suspense>
        <ForAgents status={s} />
      </main>
      <Footer status={s} />
    </>
  );
}
