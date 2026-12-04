import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Feed, Status } from "../api.ts";
import type { Balances, MyName } from "../walletContext.tsx";
import { questsOf, type Kept, type Quest, type QuestId } from "./quests.ts";

type Seen = { watched?: string; refusal?: boolean };
type Saved = { seen: Seen; kept: Record<string, Kept> };

const KEY = "nametag:quests";
/** Quests the chain finishes for an account: kept per account, so they stay done after their rows leave the feed. */
const WALLET_QUESTS: QuestId[] = ["coins", "stranger", "nametag", "named"];

function read(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved>;
    return { seen: s.seen ?? {}, kept: s.kept ?? {} };
  } catch {
    return { seen: {}, kept: {} };
  }
}

function write(s: Saved) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Without storage the quests still work for this visit, from the feed.
  }
}

/**
 * The visitor's quests, worked out from the feed, their balances and what this page saw, plus a callback for
 * each quest that finishes while they play (not the ones already done when the page opened).
 */
export function useQuests(
  { status, feed, account, balances, myName }: { status?: Status; feed?: Feed; account?: string; balances?: Balances; myName?: MyName },
  onDone: (q: Quest) => void,
) {
  const [saved, setSaved] = useState<Saved>(read);
  const me = account?.toLowerCase();

  const quests = useMemo(
    () =>
      questsOf({
        account: me,
        ntUSD: balances?.ntUSD,
        rows: feed?.rows ?? [],
        enrolledName: myName?.enrolled ? myName.name : undefined,
        seen: saved.seen,
        kept: me ? (saved.kept[me] ?? {}) : {},
        feeAnon: status?.params.feeAnon,
      }),
    [me, balances?.ntUSD, feed?.rows, myName, saved, status?.params.feeAnon],
  );

  const update = useCallback((f: (s: Saved) => Saved) => {
    setSaved((s) => {
      const next = f(s);
      write(next);
      return next;
    });
  }, []);

  const see = useCallback((seen: Seen) => update((s) => ({ ...s, seen: { ...s.seen, ...seen } })), [update]);

  // A wallet quest the chain finished is kept for this account, once the hook's fees are known (the note quotes them).
  useEffect(() => {
    if (!me || !status) return;
    const kept = saved.kept[me] ?? {};
    const add = quests.filter((q) => q.done && WALLET_QUESTS.includes(q.id) && !kept[q.id]);
    if (add.length === 0) return;
    update((s) => ({ ...s, kept: { ...s.kept, [me]: { ...(s.kept[me] ?? {}), ...Object.fromEntries(add.map((q) => [q.id, { tx: q.tx, note: q.note }])) } } }));
  }, [me, status, quests, saved.kept, update]);

  // Celebrate only what finishes during the visit: the first full read of the feed and balances is the baseline.
  const settled = Boolean(status && feed?.ready && (!me || balances));
  const before = useRef<Set<QuestId> | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    before.current = null;
  }, [me]);
  useEffect(() => {
    if (!settled) return;
    const now = new Set(quests.filter((q) => q.done).map((q) => q.id));
    if (before.current) for (const q of quests) if (q.done && !before.current.has(q.id)) done.current(q);
    before.current = now;
  }, [quests, settled]);

  return { quests, see };
}
