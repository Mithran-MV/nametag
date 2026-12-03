/**
 * The keeper (SPEC section 3, keeper/): one process, one key, never the deployer key.
 *  - Each new block, while trades are queued, it calls `checkpoint()`, which records the block-open price
 *    and grades the trades whose window has closed.
 *  - On `Graded`, it writes `nametag.score = "<score>/<graded>"` to the agent's ENS record.
 *  - On `AgentBlocked` for a fleet agent, it prunes the agent's name: it clears the ENSIP-25 link and
 *    `agent-context`, then calls `refresh`, which unenrolls it. The block itself is permanent in the hook.
 * Its writes are limited in code: a gas price ceiling and a daily transaction cap.
 *
 * Usage: npm run keeper            (runs until stopped)
 *        KEEPER_EXIT_IDLE=20 npm run keeper   (exits after 20 blocks with nothing queued and no events)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hexToString, namehash, parseAbi, parseEventLogs, type Hash, type Hex } from "viem";

import { dnsEncode } from "../../ens/src/dns.ts";
import { fleetKey, publicClient, redact, walletFor } from "../../ens/src/env.ts";
import { registrationKey } from "../../ens/src/interop.ts";
import { resolveText } from "../../ens/src/records.ts";
import { d, hookAbi, pool, withMargin } from "../../agents/src/pool.ts";

const MAX_GAS_PRICE = 2_000_000_000n; // 2 gwei: above it the keeper waits
const MAX_TX_PER_DAY = 3_000;
const REFRESH_GAS = 2_100_000n; // the hook needs REFRESH_MIN_GAS = 2,000,000 left (SPEC section 3)
const POLL_MS = 3_000;

const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)"]);
const identityAbi = parseAbi(["function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)"]);

const keeper = walletFor(fleetKey("keeper"));
const me = keeper.account.address;
const resolver = d.nametag!.parent!.resolver!;
const fleet = new Map(Object.entries(d.nametag?.agents ?? {}).map(([label, a]) => [namehash(a.name), { label, ...a }]));

const stateDir = fileURLToPath(new URL("../.state/", import.meta.url));
const usageFile = `${stateDir}usage.json`;
const logFile = `${stateDir}writes.jsonl`;

function useTx(what: string) {
  const day = new Date().toISOString().slice(0, 10);
  const u: Record<string, number> = existsSync(usageFile) ? JSON.parse(readFileSync(usageFile, "utf8")) : {};
  if ((u[day] ?? 0) + 1 > MAX_TX_PER_DAY) throw new Error(`keeper daily transaction cap ${MAX_TX_PER_DAY} reached (${what})`);
  u[day] = (u[day] ?? 0) + 1;
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(usageFile, `${JSON.stringify(u)}\n`);
}

type Call = { address: Hex; abi: readonly unknown[]; functionName: string; args?: readonly unknown[]; gas?: bigint };

async function send(what: string, call: Call) {
  while ((await publicClient.getGasPrice()) > MAX_GAS_PRICE) {
    console.log(`  gas price above ${MAX_GAS_PRICE} wei; waiting`);
    await new Promise((r) => setTimeout(r, 12_000));
  }
  const req = { ...call, account: keeper.account } as never;
  const gas = call.gas ?? withMargin(await publicClient.estimateContractGas(req));
  useTx(what);
  const hash: Hash = await keeper.writeContract({ ...(call as object), gas } as never);
  const r = await publicClient.waitForTransactionReceipt({ hash });
  const ok = r.status === "success";
  console.log(`  ${what}: ${hash} (block ${r.blockNumber}${ok ? "" : ", REVERTED"})`);
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(logFile, `${JSON.stringify({ what, hash, block: r.blockNumber.toString(), ok })}\n`, { flag: "a" });
  return r;
}

/** The ENS name for a node: a fleet agent's from the deployments file; any other enrolled agent's from
 *  its ERC-8004 `ens` metadata, accepted only if it hashes back to the node. */
async function nameOf(node: Hex): Promise<string | undefined> {
  const f = fleet.get(node);
  if (f) return f.name;
  const a = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
  if (a.agentId === 0n) return undefined;
  const raw = await publicClient.readContract({ address: d.erc8004.identityRegistry, abi: identityAbi, functionName: "getMetadata", args: [a.agentId, "ens"] }).catch(() => "0x" as Hex);
  const name = hexToString(raw);
  return namehash(name) === node ? name : undefined;
}

async function writeScore(node: Hex, score: number, graded: number) {
  const name = await nameOf(node);
  if (!name) return console.log(`  no ENS name on our resolver for ${node}; score not mirrored`);
  const value = `${score}/${graded}`;
  if ((await resolveText(name, "nametag.score")) === value) return;
  await send(`${name} nametag.score = ${value}`, { address: resolver, abi: resolverAbi, functionName: "setText", args: [dnsEncode(name), "nametag.score", value] });
}

async function prune(node: Hex) {
  const f = fleet.get(node);
  if (!f) return; // only the fleet's own names are pruned here; a visitor's name is theirs
  const regKey = registrationKey(d.chainId, d.erc8004.identityRegistry, BigInt(f.agentId));
  for (const key of [regKey, "agent-context"]) {
    if ((await resolveText(f.name, key)) === "") continue;
    await send(`prune ${f.name}: clear ${key}`, { address: resolver, abi: resolverAbi, functionName: "setText", args: [dnsEncode(f.name), key, ""] });
  }
  const a = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] });
  if (a.enrolled) {
    await send(`refresh ${f.name} (unenrolls it)`, { address: pool.hook, abi: hookAbi, functionName: "refresh", args: [node], gas: REFRESH_GAS });
  }
}

async function main() {
  console.log(`keeper ${me}; hook ${pool.hook}`);
  const [latest, pending] = await Promise.all([
    publicClient.getTransactionCount({ address: me, blockTag: "latest" }),
    publicClient.getTransactionCount({ address: me, blockTag: "pending" }),
  ]);
  if (latest !== pending) throw new Error(`keeper has ${pending - latest} transaction(s) pending; restart once they are mined`);

  const exitIdle = Number(process.env.KEEPER_EXIT_IDLE ?? 0);
  let from = BigInt(process.env.KEEPER_FROM_BLOCK ?? (await publicClient.getBlockNumber()));
  let lastCheckpoint = 0n;
  let idle = 0;
  let lastHead = 0n;
  const pendingScores = new Map<Hex, { score: number; graded: number }>();
  const pendingPrunes = new Set<Hex>();
  for (;;) {
    try {
      const done = await pass();
      if (done) return;
    } catch (err) {
      // A public RPC behind a load balancer can answer from a node a block behind; retry next tick.
      // `from` only moves after a successful read, so no event is skipped.
      console.log(`  pass failed, retrying: ${redact(err).split("\n")[0]}`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  async function pass(): Promise<boolean> {
    // One block behind the head, so every node behind the RPC endpoint has it.
    const head = (await publicClient.getBlockNumber()) - 1n;
    if (head <= lastHead) return false;
    if (lastHead) idle += Number(head - lastHead);

    // 1. Events since the last pass, in order.
    const logs = head >= from ? await publicClient.getLogs({ address: pool.hook, fromBlock: from, toBlock: head }) : [];
    lastHead = head;
    from = head + 1n;
    const events = parseEventLogs({ abi: hookAbi, logs });
    const scores = new Map<Hex, { score: number; graded: number }>();
    const blocked: Hex[] = [];
    for (const e of events) {
      if (e.eventName === "Graded") {
        console.log(`graded ${fleet.get(e.args.node)?.label ?? e.args.node}: ${e.args.toxic ? "toxic" : "benign"}, score ${e.args.score}, graded ${e.args.graded} (block ${e.blockNumber})`);
        scores.set(e.args.node, { score: e.args.score, graded: e.args.graded });
      } else if (e.eventName === "AgentBlocked") {
        console.log(`BLOCKED ${fleet.get(e.args.node)?.label ?? e.args.node} (block ${e.blockNumber})`);
        blocked.push(e.args.node);
      }
    }
    if (events.length) idle = 0;

    // 2. Mirror scores, then prune blocked fleet names. A failure here is retried: these are idempotent.
    for (const [node, s] of scores) pendingScores.set(node, s);
    for (const node of blocked) pendingPrunes.add(node);
    for (const [node, s] of pendingScores) {
      await writeScore(node, s.score, s.graded);
      pendingScores.delete(node);
    }
    for (const node of pendingPrunes) {
      await prune(node);
      pendingPrunes.delete(node);
    }

    // 3. Checkpoint while trades are queued, once per block: it records the block-open price and grades.
    const queued = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "pendingCount" });
    if (queued > 0n) idle = 0;
    if (queued > 0n && head > lastCheckpoint) {
      await send(`checkpoint (${queued} queued)`, { address: pool.hook, abi: hookAbi, functionName: "checkpoint" });
      lastCheckpoint = head;
    }

    if (exitIdle && idle >= exitIdle) {
      console.log(`idle for ${idle} blocks; exiting`);
      return true;
    }
    return false;
  }
}

main().catch((err) => {
  console.error(redact(err));
  process.exit(1);
});
