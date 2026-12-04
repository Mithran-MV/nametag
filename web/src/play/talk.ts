import type { Agent, Refusal, Status, Tier } from "../api.ts";
import { pct, tierName, units } from "../format.ts";
import { KEEPER, type PlaceId } from "./village/map.ts";
import { FRAME, type Who } from "./village/story.ts";

/**
 * What the people of the town say (ADR-0009). Pure, so it is tested in node: every number in a line comes from
 * the server's reads of Sepolia (/api/status, /api/agent, /api/refusal), never from the page.
 */

/** The app's own panels, opened from a dialogue's main choice. */
export type PanelId = "swap" | "nametag" | "bank" | "demo" | "live" | "agents" | "mcp" | "refusal";

export type Choice =
  | { label: string; open: PanelId }
  | { label: string; say: string[] }
  | { label: string; href: string }
  | { label: string; quests: true }
  | { label: string; leave: true };

export type Talk = {
  /** Who speaks, as the dialogue box names them. */
  who: string;
  /** Their Tiny Dungeon frame for the portrait, or a Tiny Town frame for a thing (the board, the signpost). */
  portrait: { sheet: "dungeon" | "town"; frame: number };
  lines: string[];
  choices: Choice[];
};

/** What the visitor brings to a conversation: their name tag, if the hook has enrolled one, and the tier it last paid. */
export type Me = { name?: string; tier?: Tier };

const LEAVE: Choice = { label: "Goodbye", leave: true };

/** The place's keeper and what they say. */
export function keeperTalk(place: PlaceId, status: Status | undefined, me: Me, refusal?: Refusal): Talk {
  const p = status?.params;
  // Until /api/status answers, the lines say who pays more, with no number: a number is only ever the hook's.
  const anon = p ? pct(p.feeAnon) : "";
  const base = p ? pct(p.feeBase) : "";
  const trusted = p ? pct(p.feeTrusted) : "";
  switch (place) {
    case "gate":
      return {
        who: "The knight (the hook)",
        portrait: { sheet: "dungeon", frame: KEEPER.knight },
        lines: [
          "I am the hook. Every swap through this gate pays the fee I stamp on it, and the fee goes to the pool's liquidity providers.",
          p
            ? `No name tag: ${anon}. A name tag I know: ${base}. A name with ${p.gradedForTrust} graded trades and a score of ${p.goodScore} or more: ${trusted}, within its allowance.`
            : "No name tag pays the most. A name tag I know pays less, and a trusted name the least. I am reading the exact fees from Sepolia.",
          `A name whose score falls to ${p?.blockAtScore ?? "the floor"} is blocked for good: its swaps revert.`,
          me.name
            ? `You wear ${me.name}.${me.tier ? ` Last time I stamped ${tierName[me.tier]}${p ? ` · ${me.tier === "ANON" ? anon : me.tier === "TRUSTED" ? trusted : base}` : ""}.` : ""}`
            : `You have no name tag, so I would stamp the stranger's fee${p ? `, ${anon}` : ""}.`,
        ],
        choices: [
          { label: "Trade at the gate", open: "swap" },
          {
            label: "How is a record graded?",
            say: [
              `Each named trade waits ${p?.windowBlocks ?? "a few"} blocks. Then I compare its price with the pool's opening prices in the blocks after it.`,
              "A trade that made money at the LPs' expense is toxic and costs score. A clean one earns score. Nothing here is a guess: it is all in my storage on Sepolia.",
            ],
          },
          LEAVE,
        ],
      };
    case "bank":
      return {
        who: "The banker",
        portrait: { sheet: "dungeon", frame: KEEPER.banker },
        lines: [
          "Welcome to the bank. Everything here is test money on Sepolia: it costs nothing and is worth nothing.",
          status ? `I hand out ${units(status.faucetAmount.ntUSD, 6, 2)} ntUSD and ${units(status.faucetAmount.ntETH, 18, 4)} ntETH, and a little Sepolia ETH for gas when your wallet is low.` : "I hand out test ntUSD and ntETH, and a little Sepolia ETH for gas when your wallet is low.",
        ],
        choices: [{ label: "Get test tokens", open: "bank" }, LEAVE],
      };
    case "shop":
      return {
        who: "The clerk",
        portrait: { sheet: "dungeon", frame: KEEPER.clerk },
        lines: [
          `A name tag here is two things: an ENS name under ${status?.parent ?? "our name"}, and an entry in the ERC-8004 agent registry. Each points at the other.`,
          `Show it at the gate and the knight prices you by your record instead of as a stranger${p ? `: ${base} instead of ${anon}` : ""}.`,
        ],
        choices: [{ label: "Get a name tag", open: "nametag" }, LEAVE],
      };
    case "demo":
      return {
        who: "The merchant",
        portrait: { sheet: "dungeon", frame: KEEPER.merchant },
        lines: [
          "No wallet? No matter. I send our demo agents to the gate with real swaps on Sepolia.",
          `steady wears a name tag and a clean record. The trader with no name pays the stranger's fee${p ? `, ${anon}` : ""}. Pick one, then watch the gate.`,
        ],
        choices: [{ label: "Send a demo agent", open: "demo" }, LEAVE],
      };
    case "board":
      return {
        who: "The notice board",
        portrait: { sheet: "town", frame: 83 },
        lines: ["Every event the hook emits is pinned here: each swap and its fee, each grade, each block, each name enrolled."],
        choices: [{ label: "Read the board", open: "live" }, LEAVE],
      };
    case "hall":
      return {
        who: "The archivist",
        portrait: { sheet: "dungeon", frame: KEEPER.archivist },
        lines: ["The hall keeps every agent's record: its ENS name and records, its ERC-8004 entry, its score, and what it would pay right now."],
        choices: [{ label: "Look up an agent", open: "agents" }, LEAVE],
      };
    case "lockup": {
      const name = refusal?.name ?? "The blocked agent";
      return {
        who: refusal?.name ?? "The lock-up",
        portrait: { sheet: "dungeon", frame: FRAME.sniper },
        lines: [
          `I'm ${name}. My trades hurt the pool's LPs, my score fell to the floor, and the hook blocked me.`,
          refusal
            ? refusal.refused
              ? `A dry run of my swap, just now, from my own account: it reverts with ${refusal.reason.split("(")[0]}. Nothing was sent.`
              : `A dry run of my swap just now did not revert: ${refusal.reason}.`
            : "Every swap under my name reverts.",
          "The keeper cleared my agent link, context and endpoint in ENS, so my name no longer links to an agent. The name itself stays, with my address and last score, for anyone to check. A new agent grew in my place. Without my name I can still trade, at the stranger's fee.",
        ],
        choices: [{ label: "See the refusal", open: "refusal" }, LEAVE],
      };
    }
    case "oracle":
      return {
        who: "The oracle",
        portrait: { sheet: "dungeon", frame: KEEPER.oracle },
        lines: [
          "Agents don't walk into town. They ask me over MCP, at /mcp: get_agent for a name's record, quote_fee for what it would pay.",
          "Any agent can ask before it trades, and the answer is the same fee the hook will charge.",
        ],
        choices: [{ label: "Ask the oracle", open: "mcp" }, LEAVE],
      };
    case "sign":
      return {
        who: "The signpost",
        portrait: { sheet: "town", frame: 83 },
        lines: [
          "Nametag: a Uniswap v4 pool on Sepolia that prices every swap by who is swapping.",
          "Everyone in this town trades for real. Every fee, grade and block you see walking past is an event the hook emitted.",
          "Your quests walk you through it: coins at the bank, a trade as a stranger, a name tag at the shop, a trade with your name.",
        ],
        choices: [
          { label: "Show my quests", quests: true },
          { label: "The classic site", href: "/classic" },
          { label: "The proof, on GitHub", href: "https://github.com/Mithran-MV/nametag/blob/main/docs/PROOF.md" },
          LEAVE,
        ],
      };
  }
}

/** A townsperson: a fleet agent tells its own record; the trader with no name and the informed-flow script say what they pay. */
export function agentTalk(who: Who, agent: Agent | undefined, status: Status | undefined): Talk {
  const anon = status ? pct(status.params.feeAnon) : "";
  const portrait = { sheet: "dungeon" as const, frame: who.frame };
  if (who.role === "anon")
    return { who: "A trader with no name", portrait, lines: [`I trade without a name tag. The knight stamps the stranger's fee on every swap I make${anon && `: ${anon}`}. It all goes to the pool's LPs.`], choices: [LEAVE] };
  if (who.role === "mover")
    return {
      who: "The informed-flow script",
      portrait,
      lines: [`I trade ahead of the price, with no name. Against a flat fee I would win at the LPs' expense; here I pay ${anon && `${anon}, `}the most anyone pays.`],
      choices: [LEAVE],
    };
  if (who.role !== "fleet") return { who: who.label, portrait, lines: ["Just passing through, on my way to the gate."], choices: [LEAVE] };
  if (!agent) return { who: who.name ?? who.label, portrait, lines: ["…"], choices: [LEAVE] };
  const h = agent.hook;
  const endpoint = agent.records["agent-endpoint[mcp]"];
  const lines = [
    `I'm ${agent.name}, agent ${h.agentId} in the ERC-8004 registry. My ENS name and that entry point at each other.`,
    h.blocked ? `The hook blocked me after ${h.graded} graded trades. My swaps revert.` : `The pool has graded ${h.graded} of my trades. My score is ${h.score}.`,
    h.blocked ? "" : `If I traded now, the knight would stamp ${tierName[agent.quote.tier]} · ${pct(agent.quote.feePips)}.`,
    endpoint ? `Other agents reach me over MCP at ${endpoint}.` : "",
  ].filter(Boolean);
  return { who: agent.name, portrait, lines, choices: [{ label: "See my record in the hall", open: "agents" }, LEAVE] };
}

/** What the prompt says beside a place: who you would talk to there, or what you would read. */
export const PROMPT: Record<PlaceId, string> = {
  gate: "Talk to the knight",
  bank: "Talk to the banker",
  shop: "Talk to the clerk",
  demo: "Talk to the merchant",
  board: "Read the notice board",
  hall: "Talk to the archivist",
  lockup: "Talk to the blocked agent",
  oracle: "Ask the oracle",
  sign: "Read the signpost",
};

/** The prompt beside one of the townspeople. */
export function promptOfWho(who: Who): string {
  if (who.role === "anon") return "Talk to the trader with no name";
  if (who.role === "mover") return "Talk to the informed-flow script";
  return `Talk to ${who.label}`;
}
