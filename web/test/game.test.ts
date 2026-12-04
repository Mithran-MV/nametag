import assert from "node:assert/strict";
import { test } from "node:test";

import type { Agent, FeedRow, Status } from "../src/api.ts";
import { currentQuest, questsOf, saved, type QuestInput } from "../src/play/quests.ts";
import { agentTalk, keeperTalk } from "../src/play/talk.ts";
import { PLACES } from "../src/play/village/map.ts";
import { ANON } from "../src/play/village/story.ts";

const ME = "0x00000000000000000000000000000000000000Aa";
let n = 0;
const base = () => ({ block: String(100 + n), tx: `0x${(++n).toString(16).padStart(64, "0")}` as const, logIndex: 0, time: 1_796_000_000 + n });
const swap = (name: string | null, tier: "ANON" | "PROBATION" | "TRUSTED", feePips: number, sender = ME): FeedRow => ({
  ...base(),
  kind: "swap",
  name,
  node: name ? "0x01" : null,
  tier,
  feePips,
  tokenIn: "ntUSD",
  amountIn: "100000000",
  amountOut: "1",
  lpFee: "0",
  sender: sender as `0x${string}`,
});
const enrolled = (name: string, account = ME): FeedRow => ({ ...base(), kind: "enrolled", name, node: "0x01", account: account as `0x${string}`, agentId: "7" });
const input = (more: Partial<QuestInput> = {}): QuestInput => ({ rows: [], seen: {}, kept: {}, feeAnon: 10_000, ...more });

test("with no wallet, the quests you can finish are watching the gate and the refusal", () => {
  const q = questsOf(input());
  assert.deepEqual(
    q.map((x) => x.done),
    [false, false, false, false, false, false],
  );
  assert.equal(currentQuest(q)?.id, "watch");
  assert.match(q.find((x) => x.id === "coins")!.hint, /Connect a wallet/);
  const later = questsOf(input({ seen: { watched: "0xabc", refusal: true } }));
  assert.equal(currentQuest(later)?.id, "coins");
  assert.equal(later[0].tx, "0xabc");
});

test("each wallet quest is finished by the visitor's own transaction, oldest first, and never by someone else's", () => {
  const rows = [swap("alice.nametag.eth", "PROBATION", 3000), enrolled("alice.nametag.eth"), swap(null, "ANON", 10_000), swap(null, "ANON", 10_000, "0x00000000000000000000000000000000000000bb")].reverse();
  // newest first, as /api/feed sends them
  rows.reverse();
  const q = questsOf(input({ account: ME.toLowerCase(), rows }));
  const by = Object.fromEntries(q.map((x) => [x.id, x]));
  assert.equal(by.coins.done, true);
  assert.equal(by.stranger.done, true);
  assert.equal(by.stranger.tx, rows.find((r) => r.kind === "swap" && r.name === null && r.sender === ME)!.tx);
  assert.equal(by.nametag.done, true);
  assert.equal(by.nametag.note, "alice.nametag.eth");
  assert.equal(by.named.done, true);
  assert.equal(by.named.note, "You paid 0.30% instead of 1.00%: 0.7 ntUSD saved on one trade.");
  // another account's swap finishes nothing
  const other = questsOf(input({ account: "0x00000000000000000000000000000000000000cc", rows }));
  assert.equal(other.find((x) => x.id === "stranger")!.done, false);
});

test("a quest stays done after its row has left the feed", () => {
  const q = questsOf(input({ account: ME, kept: { stranger: { tx: "0xdef" } } }));
  const s = q.find((x) => x.id === "stranger")!;
  assert.equal(s.done, true);
  assert.equal(s.tx, "0xdef");
});

test("the fee a name tag saved is the stranger's fee minus the fee paid, on the same amount", () => {
  assert.equal(saved(swap("a", "TRUSTED", 500) as Extract<FeedRow, { kind: "swap" }>, 10_000), "0.95 ntUSD");
});

const status = {
  parent: "nametag.eth",
  params: { feeAnon: 10_000, feeBase: 3000, feeTrusted: 500, gradedForTrust: 5, goodScore: 3, blockAtScore: -5, windowBlocks: 4 },
  faucetAmount: { ntUSD: "1000000000", ntETH: "500000000000000000" },
} as unknown as Status;

test("every place has someone to talk to, with a way to leave, and the numbers come from the hook's parameters", () => {
  for (const p of PLACES) {
    const t = keeperTalk(p.id, status, {});
    assert.ok(t.lines.length > 0, p.id);
    assert.ok(t.choices.some((c) => "leave" in c), `${p.id} has no way out`);
  }
  const knight = keeperTalk("gate", status, {});
  assert.match(knight.lines[1], /No name tag: 1\.00%\. A name tag I know: 0\.30%\. A name with 5 graded trades and a score of 3 or more: 0\.05%/);
  assert.match(knight.lines[3], /no name tag, so I would stamp the stranger's fee, 1\.00%/);
  assert.match(keeperTalk("gate", status, { name: "alice.nametag.eth", tier: "PROBATION" }).lines[3], /You wear alice\.nametag\.eth\. Last time I stamped Verified on probation · 0\.30%|You wear alice\.nametag\.eth\. Last time I stamped .* · 0\.30%/);
  assert.match(keeperTalk("bank", status, {}).lines[1], /1,?000(\.00)? ntUSD and 0\.5 ntETH/);
  const lockup = keeperTalk("lockup", status, {}, { name: "sniper.nametag.eth", refused: true, reason: "AgentBlocked(0x01)", recordedTx: null });
  assert.match(lockup.lines[1], /reverts with AgentBlocked\. Nothing was sent\./);
});

test("a fleet agent tells its own record; the trader with no name says what it pays", () => {
  const agent = {
    name: "steady-2.nametag.eth",
    records: { "agent-endpoint[mcp]": "https://nametag.hacklabs.in/mcp" },
    hook: { enrolled: true, blocked: false, account: "0x1", agentId: "3", score: 7, graded: 18, allowance0: "0", pending0: "0" },
    quote: { amount0: "100", tier: "TRUSTED", feePips: 500 },
  } as unknown as Agent;
  const t = agentTalk({ key: "steady-2", role: "fleet", label: "steady-2", name: "steady-2.nametag.eth", frame: 88 }, agent, status);
  assert.deepEqual(t.lines.slice(1, 3), ["The pool has graded 18 of my trades. My score is 7.", "If I traded now, the knight would stamp Trusted · 0.05%."]);
  assert.match(agentTalk(ANON, undefined, status).lines[0], /1\.00%/);
});

test("before /api/status answers, quests and dialogue quote no fee the hook did not send", () => {
  const by = Object.fromEntries(questsOf({ rows: [swap("me.nametag.eth", "PROBATION", 3000)], seen: {}, kept: {}, account: ME }).map((x) => [x.id, x]));
  assert.equal(by.named.note, "You paid 0.30%.");
  assert.doesNotMatch(by.stranger.hint, /%/);
  for (const place of ["gate", "shop", "demo"] as const) for (const line of keeperTalk(place, undefined, {}).lines) assert.doesNotMatch(line, /\d%/, line);
});
