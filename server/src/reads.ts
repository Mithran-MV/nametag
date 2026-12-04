import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeAbiParameters, getAddress, hexToString, namehash, parseAbi, parseEventLogs, type Address, type Hex } from "viem";
import { normalize } from "viem/ens";

import { publicClient } from "../../ens/src/env.ts";
import { registrationKey } from "../../ens/src/interop.ts";
import { resolveAddr, resolveText } from "../../ens/src/records.ts";
import { d, decodeRevert, hookAbi, managerAbi, pool, poolKey, stateViewAbi, swapTestAbi, Tier, usdPerEth } from "../../agents/src/pool.ts";
import { buildRows, feedWindow, positionFees, type HookEvent, type PoolSwap, type Row } from "./feed.ts";

/**
 * Everything the page and `/mcp` show, read from Sepolia (ADR-0005). Nothing here holds a key.
 * Amounts are strings of base units: ntUSD has 6 decimals, ntETH 18.
 */
const CHUNK = 2_000n; // blocks per getLogs call: public RPCs cap the range
const OVERLAP = 12n; // blocks read again each pass, in case a lagging node answered with too few logs
const RETRY_NAME_MS = 10 * 60_000; // a name lookup that gave nothing is asked again after this, or on a new enrol
const LABELLED = 60; // newest rows that get a sender and a timestamp, with the older rows feedWindow keeps

const positionAbi = parseAbi(["function getPositionLiquidity(uint256 tokenId) view returns (uint128)"]);
const identityAbi = parseAbi(["function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)"]);
const swapEvent = managerAbi.find((x) => x.type === "event" && x.name === "Swap")!;

const parent = d.nametag!.parent!.name;
const agents = d.nametag?.agents ?? {};
/** Fleet and scripted accounts, for labels on the feed (SPEC section 6 stand-ins). */
const ROLE: Record<string, string> = { mover: "scripted informed flow (mover)", anon: "demo trader with no name (anon)", faucet: "the page's faucet" };
const known = new Map<string, string>([
  ...Object.entries(agents).map(([label, a]) => [a.account.toLowerCase(), `demo agent ${label}`] as [string, string]),
  ...Object.entries(d.nametag?.accounts ?? {}).map(([label, a]) => [a.toLowerCase(), ROLE[label] ?? `demo account ${label}`] as [string, string]),
]);
const fleetNames = new Map<Hex, string>(Object.values(agents).map((a) => [namehash(a.name), a.name]));
const fleetIds = new Map<Hex, bigint>(Object.values(agents).map((a) => [namehash(a.name), BigInt(a.agentId)]));

/** A visitor's input that cannot be used: the server answers 400 with this message. */
export class InputError extends Error {}

/** A name typed by a visitor: normalised (ENSIP-15), at most 255 characters, at least one dot. */
export function parseName(input: string): string {
  if (typeof input !== "string" || input.length === 0 || input.length > 255) throw new InputError("a name of 1 to 255 characters");
  let name: string;
  try {
    name = normalize(input.trim());
  } catch (e) {
    throw new InputError(`not a valid ENS name: ${String((e as Error).message ?? e).split("\n")[0].slice(0, 120)}`);
  }
  if (!name.includes(".")) throw new InputError("a full name, such as steady.nametag.eth");
  return name;
}

export type FeedRow = Row & { name: string | null; sender?: Address; senderLabel?: string; time?: number };

export class Indexer {
  private hook: HookEvent[] = [];
  private swaps: PoolSwap[] = [];
  private seen = new Set<string>();
  private next = BigInt(pool.deployBlock);
  private names = new Map<Hex, string | null>(fleetNames);
  private tried = new Map<Hex, { enrolled: string; at: number }>(); // node -> a lookup that gave no name
  private senders = new Map<Hex, Address>();
  private times = new Map<string, number>();
  rows: FeedRow[] = [];
  head = 0n;

  /** Reads new logs up to one block behind the head, then labels the newest rows. */
  async poll(): Promise<void> {
    const head = (await publicClient.getBlockNumber()) - 1n;
    while (this.next <= head) {
      const start = this.next - OVERLAP > BigInt(pool.deployBlock) ? this.next - OVERLAP : BigInt(pool.deployBlock);
      const to = head - this.next >= CHUNK ? this.next + CHUNK - 1n : head;
      const [hookLogs, poolLogs] = await Promise.all([
        publicClient.getLogs({ address: pool.hook, fromBlock: start, toBlock: to }),
        publicClient.getLogs({ address: d.uniswap.poolManager, event: swapEvent, args: { id: pool.poolId }, fromBlock: start, toBlock: to }),
      ]);
      for (const e of parseEventLogs({ abi: hookAbi, logs: hookLogs })) {
        const id = `${e.transactionHash}:${e.logIndex}`;
        if (this.seen.has(id)) continue;
        this.seen.add(id);
        const base = { block: e.blockNumber, tx: e.transactionHash, logIndex: e.logIndex };
        if (e.eventName === "SwapPriced") this.hook.push({ kind: "SwapPriced", ...base, node: e.args.node, tier: e.args.tier, fee: e.args.fee, amount0: e.args.amount0 });
        else if (e.eventName === "Graded") this.hook.push({ kind: "Graded", ...base, node: e.args.node, toxic: e.args.toxic, score: e.args.score, graded: e.args.graded, allowance: e.args.allowance });
        else if (e.eventName === "AgentBlocked") this.hook.push({ kind: "AgentBlocked", ...base, node: e.args.node });
        else if (e.eventName === "Enrolled") this.hook.push({ kind: "Enrolled", ...base, node: e.args.node, account: e.args.account, agentId: e.args.agentId });
        else if (e.eventName === "Unenrolled") this.hook.push({ kind: "Unenrolled", ...base, node: e.args.node });
      }
      for (const s of poolLogs) {
        const id = `${s.transactionHash}:${s.logIndex}`;
        if (this.seen.has(id)) continue;
        this.seen.add(id);
        this.swaps.push({ block: s.blockNumber, tx: s.transactionHash, logIndex: s.logIndex, amount0: s.args.amount0!, amount1: s.args.amount1! });
      }
      this.next = to + 1n;
    }
    this.head = head;
    const rows = buildRows(this.hook, this.swaps);
    await this.label(rows);
    this.rows = rows.map((r) => ({
      ...r,
      name: "node" in r && r.node ? (this.names.get(r.node) ?? null) : null,
      sender: r.kind === "swap" ? this.senders.get(r.tx) : undefined,
      senderLabel: r.kind === "swap" ? senderLabel(this.senders.get(r.tx)) : undefined,
      time: this.times.get(r.block),
    }));
  }

  private async label(rows: Row[]) {
    // Every row gets its name: there are few names, and each costs one call, once.
    for (const node of new Set(rows.flatMap((r) => ("node" in r && r.node ? [r.node] : [])))) {
      if (this.names.has(node)) continue;
      const name = await this.nameOf(node);
      if (name !== null) this.names.set(node, name);
    }
    // A sender and a timestamp cost a call each, so only the rows a page sees first get them.
    for (const r of feedWindow(rows, LABELLED)) {
      if (r.kind === "swap" && !this.senders.has(r.tx)) this.senders.set(r.tx, (await publicClient.getTransaction({ hash: r.tx })).from);
      if (!this.times.has(r.block)) this.times.set(r.block, Number((await publicClient.getBlock({ blockNumber: BigInt(r.block) })).timestamp));
    }
  }

  /**
   * A visitor's name, from its ERC-8004 `ens` metadata, accepted only if it hashes back to the node. A node with no
   * Enrolled event yet gets its name on a later pass. A lookup that gave nothing (the metadata changed, or a lagging
   * node answered from before it was written) is asked again after RETRY_NAME_MS, or at once if the node enrols again.
   */
  private async nameOf(node: Hex): Promise<string | null> {
    const enrolled = [...this.hook].reverse().find((e) => e.kind === "Enrolled" && e.node === node);
    if (!enrolled || enrolled.kind !== "Enrolled") return null;
    const id = `${enrolled.tx}:${enrolled.logIndex}`;
    const tried = this.tried.get(node);
    if (tried?.enrolled === id && Date.now() - tried.at < RETRY_NAME_MS) return null;
    const raw = await publicClient.readContract({ address: d.erc8004.identityRegistry, abi: identityAbi, functionName: "getMetadata", args: [enrolled.agentId, "ens"] });
    const name = hexToString(raw);
    if (namehash(name) === node) return name;
    this.tried.set(node, { enrolled: id, at: Date.now() });
    return null;
  }
}

function senderLabel(a?: Address): string | undefined {
  if (!a) return undefined;
  return known.get(a.toLowerCase()) ?? "visitor";
}

/** Pool price, liquidity and the LP fees the seeded position has earned since the pool opened. */
export async function poolStats() {
  const [[sqrtPriceX96, tick], liquidity, [g0, g1], positionLiquidity] = await Promise.all([
    publicClient.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [pool.poolId] }),
    publicClient.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getLiquidity", args: [pool.poolId] }),
    publicClient.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getFeeGrowthGlobals", args: [pool.poolId] }),
    publicClient.readContract({ address: d.uniswap.positionManager, abi: positionAbi, functionName: "getPositionLiquidity", args: [BigInt(pool.positionTokenId)] }),
  ]);
  return {
    poolId: pool.poolId,
    hook: pool.hook,
    ntUSD: pool.ntUSD,
    ntETH: pool.ntETH,
    sqrtPriceX96: sqrtPriceX96.toString(),
    tick,
    usdPerEth: usdPerEth(sqrtPriceX96),
    liquidity: liquidity.toString(),
    seededPosition: {
      tokenId: pool.positionTokenId,
      liquidity: positionLiquidity.toString(),
      feesNtUSD: positionFees(g0, positionLiquidity).toString(),
      feesNtETH: positionFees(g1, positionLiquidity).toString(),
    },
  };
}

const faucetAbi = parseAbi(["function faucetAmount() view returns (uint256)"]);

/** The hook's fixed parameters (immutable) and each test token's faucet amount. */
export async function fixedFacts() {
  const [p, usd, eth] = await Promise.all([
    publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "params" }),
    publicClient.readContract({ address: pool.ntUSD, abi: faucetAbi, functionName: "faucetAmount" }),
    publicClient.readContract({ address: pool.ntETH, abi: faucetAbi, functionName: "faucetAmount" }),
  ]);
  return {
    params: {
      feeAnon: p.feeAnon,
      feeBase: p.feeBase,
      feeTrusted: p.feeTrusted,
      gradedForTrust: p.M,
      goodScore: p.GOOD,
      blockAtScore: p.FLOOR,
      reward: p.REWARD,
      penalty: p.PENALTY,
      scoreMax: p.scoreMax,
      windowBlocks: p.W,
      thetaBps: p.thetaBps,
      minAmount0: p.minAmount0.toString(),
    },
    faucetAmount: { ntUSD: usd.toString(), ntETH: eth.toString() },
  };
}

/** A name's records, its standing in the hook and the fee it would pay now for `amount0` ntUSD. */
export async function lookup(input: string, amount0 = 100_000_000n) {
  const name = parseName(input);
  const node = namehash(name);
  const [account, score, context, mcp, payment, info, [tier, fee]] = await Promise.all([
    resolveAddr(name),
    resolveText(name, "nametag.score"),
    resolveText(name, "agent-context"),
    resolveText(name, "agent-endpoint[mcp]"),
    resolveText(name, "payment-preference"),
    publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] }),
    publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "quote", args: [node, amount0] }),
  ]);
  // The ENSIP-25 link to the name's ERC-8004 entry: the enrolled agent's, or a fleet agent's from the deployments file.
  const agentId = info.agentId !== 0n ? info.agentId : fleetIds.get(node);
  const linkKey = agentId ? registrationKey(d.chainId, d.erc8004.identityRegistry, agentId) : null;
  const link = linkKey ? { key: linkKey, value: await resolveText(name, linkKey) } : null;
  return {
    name,
    node,
    underParent: name.endsWith(`.${parent}`),
    records: { addr: account ?? null, "nametag.score": score, "agent-context": context, "agent-endpoint[mcp]": mcp, "payment-preference": payment },
    erc8004Link: link, // ENSIP-25: value "1" while the name points at the entry; "" once pruned
    hook: {
      enrolled: info.enrolled,
      blocked: info.blocked,
      account: info.account,
      agentId: info.agentId.toString(),
      score: info.score,
      graded: info.graded,
      allowance0: info.allowance0.toString(),
      pending0: info.pending0.toString(),
    },
    quote: { amount0: amount0.toString(), tier: Tier[tier], feePips: fee },
  };
}

/** The fee the hook would charge `name` now for `amount0` ntUSD base units (6 decimals). */
export async function quoteFee(input: string, amount0: bigint) {
  const name = parseName(input);
  const [tier, fee] = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "quote", args: [namehash(name), amount0] });
  return { name, amount0: amount0.toString(), tier: Tier[tier], feePips: fee, feePercent: fee / 10_000 };
}

const demoFile = fileURLToPath(new URL("../../deployments/sepolia-demo.json", import.meta.url));

/**
 * The refusal, checked now: a dry run (`eth_call`, no transaction) of a 100 ntUSD swap by the blocked
 * fleet agent, naming itself, from its own account. Alongside it, the refused transaction recorded in
 * the scripted run.
 */
export async function refusalCheck(label = "sniper") {
  const a = agents[label];
  if (!a) throw new Error(`no fleet agent ${label}`);
  const recorded = (JSON.parse(readFileSync(demoFile, "utf8")) as { swaps: { label: string; ok: boolean; hash: Hex }[] }).swaps.find((s) => s.label === label && !s.ok)?.hash ?? null;
  const args = [
    poolKey,
    { zeroForOne: true, amountSpecified: -100_000_000n, sqrtPriceLimitX96: 4295128740n },
    { takeClaims: false, settleUsingBurn: false },
    encodeAbiParameters([{ type: "bytes32" }], [namehash(a.name)]),
  ] as const;
  try {
    await publicClient.simulateContract({ account: getAddress(a.account), address: d.uniswap.poolSwapTest, abi: swapTestAbi, functionName: "swap", args, gas: 2_000_000n });
    return { name: a.name, refused: false, reason: "the dry run did not revert", recordedTx: recorded };
  } catch (e) {
    const reason = decodeRevert(e);
    return { name: a.name, refused: reason.includes("AgentBlocked"), reason, recordedTx: recorded };
  }
}
