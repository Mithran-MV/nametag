import { createContext, useContext, type ReactNode } from "react";

import { api, type Actions, type Feed, type Status } from "./api.ts";
import { usePoll } from "./usePoll.ts";

/** The server's three live reads, polled once for the whole page and shared by the landing page and the app. */
type Live = {
  status?: Status;
  statusError?: string;
  feed?: Feed;
  actions?: Actions;
  refresh: () => void;
};

const LiveContext = createContext<Live>({ refresh: () => undefined });

const feed200 = () => api.feed(200);

export function LiveProvider({ children }: { children: ReactNode }) {
  const status = usePoll(api.status, 20_000);
  const feed = usePoll(feed200, 12_000);
  const actions = usePoll(api.actions, 15_000);
  const refresh = () => {
    status.refresh();
    feed.refresh();
    actions.refresh();
  };
  return (
    <LiveContext.Provider value={{ status: status.data, statusError: status.error, feed: feed.data, actions: actions.data, refresh }}>{children}</LiveContext.Provider>
  );
}

export const useLive = () => useContext(LiveContext);

export const explorerOf = (s?: Status) => s?.explorer ?? "https://sepolia.etherscan.io";
export const steadyNameOf = (s?: Status) => s?.fleet.find((a) => a.label === "steady")?.name ?? "steady.nametag.eth";
