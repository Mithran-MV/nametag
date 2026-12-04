import type { FeedRow } from "../api.ts";
import { decimalsOf, pct, units } from "../format.ts";
import type { PlaceId } from "./village/map.ts";

/**
 * The town's quests (ADR-0009): the core loop, played. A quest is done when the chain says so (a swap from the
 * visitor's account priced by the hook, an Enrolled event for it) or when the page itself saw it (the dry run
 * that reverted), never because a button was clicked. Pure, so it is tested in node.
 */
export type QuestId = "watch" | "refusal" | "coins" | "stranger" | "nametag" | "named";

export type Quest = {
  id: QuestId;
  title: string;
  /** What to do, in one line. */
  hint: string;
  /** Where in town it is done. */
  place: PlaceId;
  done: boolean;
  /** The transaction that finished it. */
  tx?: string;
  /** What finishing it showed, such as the fee a name tag saved. */
  note?: string;
};

export type Kept = Partial<Record<QuestId, { tx?: string; note?: string }>>;

export type QuestInput = {
  account?: string;
  ntUSD?: bigint;
  /** Feed rows, newest first. */
  rows: FeedRow[];
  /** The visitor's name, once the hook has enrolled it. */
  enrolledName?: string;
  /** What this page saw for itself: a demo swap's transaction the visitor watched, a refusal it ran. */
  seen: { watched?: string; refusal?: boolean };
  /** Quests finished earlier, so a quest stays done after its row leaves the feed. */
  kept: Kept;
  /** The hook's fee for a swap with no name, in hundredths of a bip; undefined until /api/status answers. */
  feeAnon?: number;
};

/** The fee a named swap saved against the stranger's fee on the same amount, readable. */
export function saved(row: Extract<FeedRow, { kind: "swap" }>, feeAnon: number): string {
  const diff = BigInt(Math.max(0, feeAnon - row.feePips));
  const amount = (BigInt(row.amountIn) * diff) / 1_000_000n;
  return `${units(amount, decimalsOf(row.tokenIn), 4)} ${row.tokenIn}`;
}

export function questsOf(q: QuestInput): Quest[] {
  const me = q.account?.toLowerCase();
  const mine = (r: FeedRow) => (r.kind === "swap" ? r.sender?.toLowerCase() === me : r.kind === "enrolled" ? r.account.toLowerCase() === me : false);
  const own = me ? q.rows.filter(mine) : [];
  // Oldest first, so each quest is finished by the first transaction that did it.
  const first = <T extends FeedRow>(test: (r: FeedRow) => r is T) => [...own].reverse().find(test);
  const stranger = first((r): r is Extract<FeedRow, { kind: "swap" }> => r.kind === "swap" && r.name === null);
  const named = first((r): r is Extract<FeedRow, { kind: "swap" }> => r.kind === "swap" && r.name !== null && r.tier !== "ANON");
  const enrolled = first((r): r is Extract<FeedRow, { kind: "enrolled" }> => r.kind === "enrolled");

  const quest = (id: QuestId, title: string, hint: string, place: PlaceId, done: boolean, tx?: string, note?: string): Quest => {
    const kept = q.kept[id];
    if (!done && kept) return { id, title, hint, place, done: true, tx: kept.tx, note: kept.note };
    return { id, title, hint, place, done, tx, note };
  };

  return [
    quest("watch", "Watch the gate", "Ask the merchant at the trading cart to send a demo agent, then watch the knight stamp its fee.", "demo", Boolean(q.seen.watched), q.seen.watched),
    quest("refusal", "See a refusal", "Visit the lock-up: the blocked agent's swap reverts, checked live.", "lockup", Boolean(q.seen.refusal)),
    quest(
      "coins",
      "Coins for the road",
      me ? "Get free test tokens at the bank." : "Connect a wallet (top right), then get free test tokens at the bank.",
      "bank",
      Boolean(me && ((q.ntUSD ?? 0n) > 0n || own.length > 0)),
    ),
    quest("stranger", "Trade as a stranger", `Swap at the gate with no name tag. The knight stamps the stranger's fee${q.feeAnon === undefined ? "" : `, ${pct(q.feeAnon)}`}.`, "gate", Boolean(stranger), stranger?.tx),
    quest(
      "nametag",
      "Get a name tag",
      "At the shop: claim an ENS name, register it in ERC-8004, link the two and enroll.",
      "shop",
      Boolean(enrolled || (me && q.enrolledName)),
      enrolled?.tx,
      enrolled?.name ?? q.enrolledName,
    ),
    quest(
      "named",
      "Trade with your name",
      "Swap at the gate wearing your name tag, and see what it saves you.",
      "gate",
      Boolean(named),
      named?.tx,
      named ? (q.feeAnon === undefined ? `You paid ${pct(named.feePips)}.` : `You paid ${pct(named.feePips)} instead of ${pct(q.feeAnon)}: ${saved(named, q.feeAnon)} saved on one trade.`) : undefined,
    ),
  ];
}

/** The quest to show in the tracker: the first one not done, or none when all are. */
export const currentQuest = (quests: Quest[]) => quests.find((x) => !x.done);
