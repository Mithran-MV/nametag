/**
 * The keeper (SPEC section 3, keeper/): one process, one key, never the deployer key.
 *  - Each new block, while trades are queued, it calls `checkpoint()`, which records the block-open price
 *    and grades the trades whose window has closed.
 *  - On `Graded`, it writes `nametag.score = "<score>/<graded>"` to the agent's ENS record, for names
 *    under our parent name: on our resolver for the fleet, on a visitor's own resolver for a visitor name
 *    (ADR-0006), which grants it setText when the page creates it. A visitor name is written only while its
 *    resolver is the one the page created (no one can upgrade that one), at most VISITOR_WRITES_PER_NAME a
 *    day per name and VISITOR_WRITES_PER_DAY in all, and every score write has a gas ceiling.
 *  - On `AgentBlocked` for a fleet agent, it prunes the agent's name: it clears the ENSIP-25 link,
 *    `agent-context` and `agent-endpoint[mcp]` (PRUNED_KEYS), then calls `refresh`, which unenrolls it. The
 *    block itself is permanent in the hook. On start it re-checks every blocked fleet name the same way, so
 *    a prune that was cut short, or a key added to PRUNED_KEYS later, is finished.
 *
 * Money safety (AGENTS.md): one process per key (a lock file); a fee cap on every transaction and a daily
 * transaction cap; nothing new is sent while one of its transactions is unconfirmed, so a timed-out write
 * is looked up, never re-sent blindly; a reverted write counts as failed; each step re-reads the chain
 * before writing and checks the result after. Each score and prune is retried on its own, so one failing
 * name never stops the others or the checkpoints. Waiting for an unconfirmed write is not a failed try;
 * an item that fails MAX_TRIES times is saved in .state/dropped.json and tried again on the next start.
 *
 * Usage: npm run keeper            (runs until stopped)
 *        KEEPER_EXIT_IDLE=20 npm run keeper   (exits after 20 blocks with nothing queued and no events)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hexToString, labelhash, namehash, parseAbi, parseEventLogs, type Hash, type Hex } from "viem";

import { dnsEncode } from "../../ens/src/dns.ts";
import { fleetKey, publicClient, redact, walletFor } from "../../ens/src/env.ts";
import { registrationKey } from "../../ens/src/interop.ts";
import { PRUNED_KEYS } from "../../ens/src/keeper-keys.ts";
import { holdKey } from "../../ens/src/lock.ts";
import { readsBack, resolveText } from "../../ens/src/records.ts";
import { visitorSalt } from "../../ens/src/visitor.ts";
import { d, hookAbi, MAX_GAS_PRICE, pool, withMargin } from "../../agents/src/pool.ts";

const MAX_TX_PER_DAY = 3_000;
const MAX_TRIES = 5; // per score write or prune, then it is dropped with a log line
/** A score write measured 54,037 gas; a first write of a key about 153k (docs/notes/ensv2-writes.md). */
const SCORE_GAS_REFUSE = 300_000n; // an estimate above this is refused
const SCORE_GAS_MAX = 400_000n; // the most a score write is sent with
const VISITOR_WRITES_PER_NAME = 12; // a day, per visitor name
const VISITOR_WRITES_PER_DAY = 200; // a day, all visitor names together
const REFRESH_GAS = 2_100_000n; // the hook needs REFRESH_MIN_GAS = 2,000,000 left (SPEC section 3)
const RECEIPT_TIMEOUT_MS = 120_000;
const POLL_MS = 3_000;
const CHUNK = 2_000n; // blocks per getLogs call: public RPCs cap the range
const OVERLAP = 12n; // blocks read again each pass, in case a lagging node answered with too few logs

const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)"]);
const identityAbi = parseAbi(["function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)"]);
const subregistryAbi = parseAbi(["function getResolver(string label) view returns (address)", "function getOwner(uint256 anyId) view returns (address)"]);
const factoryAbi = parseAbi(["function predictProxyAddress(address deployer, uint256 salt) view returns (address)"]);
const pageWallet = d.nametag?.accounts?.faucet; // creates visitors' resolvers (ADR-0006)
/** EIP-1967 implementation slot: a visitor resolver must still run the ENS PermissionedResolver it was made with. */
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

const keeper = walletFor(fleetKey("keeper"));
const me = keeper.account.address;
const parent = d.nametag!.parent!;
const resolver = parent.resolver!;
const fleet = new Map(Object.entries(d.nametag?.agents ?? {}).map(([label, a]) => [namehash(a.name), { label, ...a }]));

const stateDir = fileURLToPath(new URL("../.state/", import.meta.url));
const usageFile = `${stateDir}usage.json`;
const cursorFile = `${stateDir}cursor.json`;
const logFile = `${stateDir}writes.jsonl`;
const droppedFile = `${stateDir}dropped.json`; // items that failed MAX_TRIES times, retried on the next start

/** Counts one transaction against the daily cap, and for a visitor's name against its own caps too. */
function useTx(what: string, visitorNode?: Hex) {
  const day = new Date().toISOString().slice(0, 10);
  const u: Record<string, number> = existsSync(usageFile) ? JSON.parse(readFileSync(usageFile, "utf8")) : {};
  if ((u[day] ?? 0) + 1 > MAX_TX_PER_DAY) throw new Error(`keeper daily transaction cap ${MAX_TX_PER_DAY} reached (${what})`);
  const all = `${day}|visitors`;
  const one = `${day}|${visitorNode}`;
  if (visitorNode) {
    if ((u[all] ?? 0) + 1 > VISITOR_WRITES_PER_DAY) throw new Error(`daily cap of ${VISITOR_WRITES_PER_DAY} visitor writes reached (${what})`);
    if ((u[one] ?? 0) + 1 > VISITOR_WRITES_PER_NAME) throw new Error(`daily cap of ${VISITOR_WRITES_PER_NAME} writes for this name reached (${what})`);
    u[all] = (u[all] ?? 0) + 1;
    u[one] = (u[one] ?? 0) + 1;
  }
  u[day] = (u[day] ?? 0) + 1;
  for (const k of Object.keys(u)) if (k.slice(0, 10) < day) delete u[k]; // only today's counts matter
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(usageFile, `${JSON.stringify(u)}\n`);
}

type Call = { address: Hex; abi: readonly unknown[]; functionName: string; args?: readonly unknown[]; gas?: bigint; gasMax?: bigint; visitorNode?: Hex };

/** A keeper transaction is still unconfirmed. Waiting for it is not a failed try. */
class InFlight extends Error {}

/** Throws InFlight, so the step waits for a later pass, if any keeper transaction is still unconfirmed. */
async function nothingInFlight() {
  const [latest, pending] = await Promise.all([
    publicClient.getTransactionCount({ address: me, blockTag: "latest" }),
    publicClient.getTransactionCount({ address: me, blockTag: "pending" }),
  ]);
  if (latest !== pending) throw new InFlight(`${pending - latest} keeper transaction(s) still pending; waiting for them before sending more`);
}

async function send(what: string, call: Call) {
  await nothingInFlight();
  const gasPrice = await publicClient.getGasPrice();
  if (gasPrice > MAX_GAS_PRICE) throw new Error(`gas price ${gasPrice} wei is above the keeper's ceiling ${MAX_GAS_PRICE}`);
  const { gasMax, visitorNode, ...tx } = call;
  let gas = tx.gas;
  if (gas === undefined) {
    const estimate = await publicClient.estimateContractGas({ ...tx, account: keeper.account } as never);
    if (gasMax !== undefined) {
      if (estimate > SCORE_GAS_REFUSE) throw new Error(`${what} would use ${estimate} gas, above the ${SCORE_GAS_REFUSE} a score write may`);
      gas = estimate + estimate / 2n < gasMax ? estimate + estimate / 2n : gasMax;
    } else {
      gas = withMargin(estimate);
    }
  }
  useTx(what, visitorNode);
  const hash: Hash = await keeper.writeContract({ ...(tx as object), gas, maxFeePerGas: MAX_GAS_PRICE } as never);
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(logFile, `${JSON.stringify({ what, hash, sent: new Date().toISOString() })}\n`, { flag: "a" });
  const r = await publicClient.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
  if (r.status !== "success") throw new Error(`${what} reverted: ${hash}`);
  console.log(`  ${what}: ${hash} (block ${r.blockNumber})`);
  return r;
}

/** The ENS name for a node, if it is under our parent name: a fleet agent's from the deployments file;
 *  any other agent's from its ERC-8004 `ens` metadata, accepted only if it hashes back to the node. */
async function nameOf(node: Hex): Promise<string | undefined> {
  const f = fleet.get(node);
  if (f) return f.name;
  const a = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
  if (a.agentId === 0n) return undefined;
  const raw = await publicClient.readContract({ address: d.erc8004.identityRegistry, abi: identityAbi, functionName: "getMetadata", args: [a.agentId, "ens"] });
  const name = hexToString(raw);
  if (namehash(name) !== node || !name.endsWith(`.${parent.name}`)) return undefined;
  return name;
}

/**
 * The resolver to write `name`'s score to: ours for a fleet name. For a visitor name (ADR-0006), only the resolver
 * the page created for its owner, still running the ENS PermissionedResolver implementation, so a write costs what
 * a PermissionedResolver `setText` costs. A name pointed at any other resolver, passed to a new owner, or whose
 * resolver was upgraded, is not written: undefined.
 */
async function resolverOf(node: Hex, name: string): Promise<Hex | undefined> {
  if (fleet.has(node)) return resolver;
  const label = name.slice(0, -(parent.name.length + 1));
  if (!label || label.includes(".") || !pageWallet) return undefined;
  const [current, owner] = await Promise.all([
    publicClient.readContract({ address: parent.subregistry!, abi: subregistryAbi, functionName: "getResolver", args: [label] }),
    publicClient.readContract({ address: parent.subregistry!, abi: subregistryAbi, functionName: "getOwner", args: [BigInt(labelhash(label))] }),
  ]);
  const made = await publicClient.readContract({ address: d.ens.verifiableFactory, abi: factoryAbi, functionName: "predictProxyAddress", args: [pageWallet, visitorSalt(label, owner)] });
  if (current.toLowerCase() !== made.toLowerCase()) return undefined;
  const impl = (await publicClient.getStorageAt({ address: current, slot: IMPL_SLOT })) ?? "0x";
  return `0x${impl.slice(-40)}`.toLowerCase() === d.ens.permissionedResolverImpl.toLowerCase() ? current : undefined;
}

/** Mirrors the hook's current score (not the event's, which may be stale by now). */
async function writeScore(node: Hex) {
  const name = await nameOf(node);
  if (!name) return console.log(`  ${node} is not a name under ${parent.name}; its score is not mirrored`);
  const target = await resolverOf(node, name);
  if (!target) return console.log(`  ${name} is not on the resolver the page created for it; its score is not mirrored`);
  const a = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
  const value = `${a.score}/${a.graded}`;
  if ((await resolveText(name, "nametag.score")) === value) return;
  await send(`${name} nametag.score = ${value}`, {
    address: target,
    abi: resolverAbi,
    functionName: "setText",
    args: [dnsEncode(name), "nametag.score", value],
    gasMax: SCORE_GAS_MAX,
    visitorNode: fleet.has(node) ? undefined : node,
  });
  if (!(await readsBack(() => resolveText(name, "nametag.score"), value))) throw new Error(`${name} nametag.score does not read ${value} after the write`);
}

async function prune(node: Hex) {
  const f = fleet.get(node);
  if (!f) return; // only the fleet's own names are pruned; a visitor's name is theirs
  const state = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
  if (!state.blocked) return; // only a name the hook has blocked is pruned, whatever queued it
  const keys = [registrationKey(d.chainId, d.erc8004.identityRegistry, BigInt(f.agentId)), ...PRUNED_KEYS];
  for (const key of keys) {
    if ((await resolveText(f.name, key)) === "") continue;
    await send(`prune ${f.name}: clear ${key}`, { address: resolver, abi: resolverAbi, functionName: "setText", args: [dnsEncode(f.name), key, ""] });
  }
  const before = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
  if (before.enrolled) {
    await send(`refresh ${f.name} (unenrolls it)`, { address: pool.hook, abi: hookAbi, functionName: "refresh", args: [node], gas: REFRESH_GAS });
  }
  const after = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
  const cleared = await readsBack(async () => String((await Promise.all(keys.map((k) => resolveText(f.name, k)))).every((v) => v === "")), "true");
  if (!cleared || after.enrolled) throw new Error(`prune of ${f.name} incomplete: records cleared ${cleared}, still enrolled ${after.enrolled}`);
}

type Dropped = { hook: string; scores: Hex[]; prunes: Hex[] };

function loadDropped(): Dropped {
  const empty = { hook: pool.hook, scores: [], prunes: [] };
  if (!existsSync(droppedFile)) return empty;
  const x = JSON.parse(readFileSync(droppedFile, "utf8")) as Dropped;
  return x.hook.toLowerCase() === pool.hook.toLowerCase() ? x : empty;
}

function saveDropped(x: Dropped) {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(droppedFile, `${JSON.stringify(x)}\n`);
}

function loadCursor(): bigint | undefined {
  if (!existsSync(cursorFile)) return undefined;
  const c = JSON.parse(readFileSync(cursorFile, "utf8")) as { hook: string; from: string };
  return c.hook.toLowerCase() === pool.hook.toLowerCase() ? BigInt(c.from) : undefined;
}

function saveCursor(from: bigint) {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(cursorFile, `${JSON.stringify({ hook: pool.hook, from: from.toString() })}\n`);
}

async function main() {
  holdKey("keeper");
  console.log(`keeper ${me}; hook ${pool.hook}`);

  const exitIdle = Number(process.env.KEEPER_EXIT_IDLE ?? 0);
  const env = process.env.KEEPER_FROM_BLOCK;
  // With no cursor it starts at the pool's deploy block, so nothing emitted while it was down is missed.
  const deployBlock = BigInt(pool.deployBlock);
  let from = env ? BigInt(env) : (loadCursor() ?? deployBlock);
  if (from < deployBlock) from = deployBlock; // no events before it, and a lower start breaks the overlap
  let lastHead = from - 1n;
  const seen = new Map<string, bigint>(); // `${tx}:${logIndex}` -> block, for logs read twice in the overlap
  let lastCheckpoint = 0n;
  let idle = 0;
  const scores = new Map<Hex, number>(); // node -> failed tries
  const prunes = new Map<Hex, number>();

  // Items dropped by an earlier run are tried again; if they fail MAX_TRIES times more, they are saved again.
  const dropped = loadDropped();
  for (const n of dropped.scores) scores.set(n, 0);
  for (const n of dropped.prunes) prunes.set(n, 0);
  if (dropped.scores.length + dropped.prunes.length) console.log(`retrying ${dropped.scores.length + dropped.prunes.length} item(s) dropped by an earlier run`);
  saveDropped({ hook: pool.hook, scores: [], prunes: [] });

  // Reconcile the fleet on start, so nothing that happened while the keeper was down is missed.
  for (const node of fleet.keys()) {
    const a = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
    if (a.graded > 0) scores.set(node, 0);
    if (a.blocked) prunes.set(node, 0);
  }

  async function retry(what: string, kind: "scores" | "prunes", items: Map<Hex, number>, step: (node: Hex) => Promise<void>) {
    for (const [node, tries] of items) {
      try {
        await step(node);
        items.delete(node);
      } catch (err) {
        if (err instanceof InFlight) return console.log(`  ${what} waits: ${err.message}`); // not a failed try
        const label = fleet.get(node)?.label ?? node;
        if (tries + 1 >= MAX_TRIES) {
          items.delete(node);
          const d = loadDropped();
          if (!d[kind].includes(node)) d[kind].push(node);
          saveDropped(d);
          console.log(`  ${what} ${label} failed ${MAX_TRIES} times; saved in .state/dropped.json for the next start: ${redact(err).split("\n")[0]}`);
        } else {
          items.set(node, tries + 1);
          console.log(`  ${what} ${label} failed (try ${tries + 1}), will retry: ${redact(err).split("\n")[0]}`);
        }
      }
    }
  }

  async function pass(): Promise<boolean> {
    // One block behind the head, so every node behind a load-balanced endpoint has it, and at most CHUNK
    // blocks per call. `from` moves only after a successful read, so no event is skipped; the last OVERLAP
    // blocks are read again in case a node that lagged returned an empty list instead of an error.
    const head = (await publicClient.getBlockNumber()) - 1n;
    if (head <= lastHead) return false;
    const to = head - from >= CHUNK ? from + CHUNK - 1n : head;
    idle += Number(to - lastHead);
    const start = from - OVERLAP > deployBlock ? from - OVERLAP : deployBlock;
    const logs = to >= from ? await publicClient.getLogs({ address: pool.hook, fromBlock: start, toBlock: to }) : [];
    lastHead = to;
    from = to + 1n;
    for (const [id, block] of seen) if (block < start) seen.delete(id);
    for (const e of parseEventLogs({ abi: hookAbi, logs })) {
      if (e.eventName !== "Graded" && e.eventName !== "AgentBlocked") continue;
      const id = `${e.transactionHash}:${e.logIndex}`;
      if (seen.has(id)) continue;
      seen.set(id, e.blockNumber);
      idle = 0;
      const who = fleet.get(e.args.node)?.label ?? e.args.node;
      if (e.eventName === "Graded") {
        console.log(`graded ${who}: ${e.args.toxic ? "toxic" : "benign"}, score ${e.args.score}, graded ${e.args.graded} (block ${e.blockNumber})`);
        if (!scores.has(e.args.node)) scores.set(e.args.node, 0);
      } else {
        console.log(`BLOCKED ${who} (block ${e.blockNumber})`);
        if (!prunes.has(e.args.node)) prunes.set(e.args.node, 0);
      }
    }

    // Each step on its own: a failure in one never stops the others.
    await retry("score for", "scores", scores, writeScore);
    await retry("prune of", "prunes", prunes, prune);
    try {
      const queued = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "pendingCount" });
      if (queued > 0n) idle = 0;
      if (queued > 0n && head > lastCheckpoint) {
        await send(`checkpoint (${queued} queued)`, { address: pool.hook, abi: hookAbi, functionName: "checkpoint" });
        lastCheckpoint = head;
      }
    } catch (err) {
      console.log(`  checkpoint ${err instanceof InFlight ? "waits" : "failed, will retry"}: ${redact(err).split("\n")[0]}`);
    }

    // Saved only when nothing read so far is still waiting, so a restart replays what was not done.
    if (scores.size === 0 && prunes.size === 0) saveCursor(from);
    if (exitIdle && idle >= exitIdle && scores.size === 0 && prunes.size === 0) {
      console.log(`idle for ${idle} blocks; exiting`);
      return true;
    }
    return false;
  }

  for (;;) {
    try {
      if (await pass()) return;
    } catch (err) {
      console.log(`  pass failed, retrying: ${redact(err).split("\n")[0]}`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((err) => {
  console.error(redact(err));
  process.exit(1);
});
