/**
 * The scripted demo run on Sepolia (SPEC section 7; docs/DEMO.md). Run it with the keeper running
 * (`npm run keeper`), which records block-open prices and grades queued trades.
 *
 *  1. steady and sniper enroll from their own accounts (only an account enrolls itself).
 *  2. anon swaps with no identity: ANON fee.
 *  3. steady makes small two-sided trades at PROBATION until it has M benign grades and score >= GOOD.
 *  4. steady swaps inside its allowance (TRUSTED) and above it (VERIFIED).
 *  5. sniper trades one block ahead of mover's large moves, twice. Both trades grade toxic: blocked.
 *  6. sniper swaps as itself again. The hook refuses it with AgentBlocked, on chain.
 *
 * Every swap is a real transaction from the agent's own key, within its caps (caps.ts). Results, with
 * the LP fee each swap paid, go to deployments/sepolia-demo.json.
 *
 * Usage: npm run agents:demo
 *
 * Once the live server holds steady and anon (ADR-0005), do not run this script on another machine: the
 * server's queue is then those keys' only writer, and the caps' usage file lives on the server.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Hex } from "viem";

import { dnsEncode } from "../../ens/src/dns.ts";
import { fleetKey, publicClient, redact, walletFor } from "../../ens/src/env.ts";
import { holdKey } from "../../ens/src/lock.ts";
import type { Label } from "./caps.ts";
import { d, fmt, hookAbi, nodeOf, pool, slot0, stateViewAbi, swap, Tier, usdPerEth, type SwapResult } from "./pool.ts";

const out = fileURLToPath(new URL("../../deployments/sepolia-demo.json", import.meta.url));
const ntUSD = (n: number) => BigInt(Math.round(n * 1e6)); // ntUSD base units, 6 decimals

const agents = d.nametag!.agents!;
const keys: Record<Exclude<Label, "steady-2">, Hex> = { steady: fleetKey("steady"), sniper: fleetKey("sniper"), mover: fleetKey("mover"), anon: fleetKey("anon") };
const node = { steady: nodeOf(agents.steady.name), sniper: nodeOf(agents.sniper.name) };

const results: (SwapResult & { step: string })[] = [];
const notes: string[] = [];

function log(r: SwapResult, step: string) {
  results.push({ ...r, step });
  const lp = r.lpFee === undefined ? "" : `, LP fee ${fmt(r.lpFee, r.tokenIn === "ntUSD" ? 6 : 18, 6)} ${r.tokenIn}`;
  const what = r.ok ? `${r.tier} fee ${r.fee}${lp}` : `REVERTED: ${r.revert}`;
  console.log(`  ${step} [${r.label}] ${what} — ${r.hash} (block ${r.block}, gas ${r.gasUsed})`);
  save();
}

function save() {
  const json = JSON.stringify(
    { hook: pool.hook, poolId: pool.poolId, run: new Date().toISOString(), notes, swaps: results },
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  );
  writeFileSync(out, `${json}\n`);
}

async function agent(n: Hex) {
  return publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [n] });
}

async function waitFor(what: string, cond: () => Promise<boolean>, maxBlocks = 60) {
  const start = await publicClient.getBlockNumber();
  process.stdout.write(`  waiting for ${what}`);
  while (!(await cond())) {
    if ((await publicClient.getBlockNumber()) - start > BigInt(maxBlocks)) throw new Error(`timed out waiting for ${what}; is the keeper running?`);
    process.stdout.write(".");
    await new Promise((r) => setTimeout(r, 4_000));
  }
  console.log(" ok");
}

async function enroll(label: "steady" | "sniper") {
  const a = agents[label];
  const wallet = walletFor(keys[label]);
  if (wallet.account.address !== a.account) throw new Error(`${label} key does not match its account`);
  const current = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "nodeOf", args: [a.account] });
  if (current === node[label]) return console.log(`  ${a.name} already enrolled`);
  const hash = await wallet.writeContract({ address: pool.hook, abi: hookAbi, functionName: "enroll", args: [dnsEncode(a.name), a.account, BigInt(a.agentId)] });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`enroll ${label} reverted: ${hash}`);
  console.log(`  ${a.name} enrolled from its own account: ${hash} (block ${r.blockNumber}, gas ${r.gasUsed})`);
  notes.push(`enroll ${a.name}: ${hash}`);
  save();
}

async function nothingPending() {
  for (const [label, key] of Object.entries(keys)) {
    const address = walletFor(key).account.address;
    const [latest, pending] = await Promise.all([
      publicClient.getTransactionCount({ address, blockTag: "latest" }),
      publicClient.getTransactionCount({ address, blockTag: "pending" }),
    ]);
    if (latest !== pending) throw new Error(`${label} has ${pending - latest} transaction(s) pending; rerun once they are mined`);
  }
}

async function feeGrowth() {
  const [g0, g1] = await publicClient.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getFeeGrowthGlobals", args: [pool.poolId] });
  const L = await publicClient.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getLiquidity", args: [pool.poolId] });
  return { g0, g1, L };
}

async function main() {
  for (const label of Object.keys(keys)) holdKey(label);
  await nothingPending();
  const p = d.nametag!.parent!;
  const params = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "params" });
  console.log(`hook ${pool.hook} under ${p.name}; M ${params.M}, GOOD ${params.GOOD}, FLOOR ${params.FLOOR}, W ${params.W}`);
  const fg0 = await feeGrowth();
  const { sqrtPriceX96 } = await slot0();
  console.log(`pool price: 1 ntETH = ${usdPerEth(sqrtPriceX96).toFixed(2)} ntUSD`);

  console.log("1. enroll");
  await enroll("steady");
  await enroll("sniper");

  console.log("2. anon swaps with no identity");
  log(await swap({ label: "anon", key: keys.anon, zeroForOne: true, usd: ntUSD(150), limitBps: 100 }), "anon sells ntUSD");

  console.log("3. steady builds its record at PROBATION");
  // Each identity trade of at least minAmount0 is queued and later graded; stop sending once the trades
  // already queued would reach M grades and GOOD if benign, and wait for them.
  const graded0 = (await agent(node.steady)).graded;
  let sent = 0;
  let side = true;
  for (let i = 0; i < 12; i++) {
    const a = await agent(node.steady);
    if (a.graded >= params.M && a.score >= params.GOOD) break;
    const queued = sent - (a.graded - graded0);
    if (queued > 0 && a.graded + queued >= params.M && a.score + queued * params.REWARD >= params.GOOD) {
      await waitFor(`steady's ${queued} queued trade(s) to be graded`, async () => (await agent(node.steady)).pending0 === 0n);
      continue;
    }
    const r = await swap({ label: "steady", key: keys.steady, zeroForOne: side, usd: ntUSD(200), identity: node.steady, limitBps: 100 });
    log(r, `steady trade ${i + 1}`);
    if (!r.ok) throw new Error("steady's swap reverted; stopping before anything else is sent");
    if (r.tier !== "ANON") sent++; // queued for grading
    side = !side;
  }
  await waitFor("steady's queue to clear", async () => (await agent(node.steady)).pending0 === 0n);
  let s = await agent(node.steady);
  console.log(`  steady: graded ${s.graded}, score ${s.score}, allowance ${fmt(s.allowance0, 6)} ntUSD`);
  if (s.graded < params.M || s.score < params.GOOD) throw new Error("steady did not reach VERIFIED with a good score");

  console.log("4. steady at TRUSTED (inside its allowance) and VERIFIED (above it)");
  const inside = s.allowance0 / 2n; // ntUSD base units, 6 decimals
  const [tTier] = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "quote", args: [node.steady, inside] });
  console.log(`  quote for ${fmt(inside, 6)} ntUSD: ${Tier[tTier]}`);
  log(await swap({ label: "steady", key: keys.steady, zeroForOne: false, usd: inside, identity: node.steady, limitBps: 100 }), "steady inside its allowance");
  s = await agent(node.steady);
  const above = s.allowance0 * 3n; // ntUSD base units, 6 decimals: more than the allowance can cover
  log(await swap({ label: "steady", key: keys.steady, zeroForOne: true, usd: above, identity: node.steady, limitBps: 100 }), "steady above its allowance");
  await waitFor("steady's queue to clear before the price moves", async () => (await agent(node.steady)).pending0 === 0n);

  console.log("5. sniper trades one block ahead of mover, twice");
  for (const down of [true, false]) {
    log(await swap({ label: "sniper", key: keys.sniper, zeroForOne: down, usd: ntUSD(300), identity: node.sniper, limitBps: 100 }), `sniper ${down ? "sells" : "buys"} ntUSD ahead of mover`);
    log(await swap({ label: "mover", key: keys.mover, zeroForOne: down, usd: ntUSD(80_000), limitBps: 200 }), `mover moves the price ${down ? "down" : "up"} 2%`);
  }
  await waitFor("sniper to be blocked", async () => (await agent(node.sniper)).blocked, 40);
  const sn = await agent(node.sniper);
  console.log(`  sniper: blocked, score ${sn.score}, graded ${sn.graded}`);

  console.log("6. sniper tries to swap as itself again");
  log(await swap({ label: "sniper", key: keys.sniper, zeroForOne: true, usd: ntUSD(100), identity: node.sniper, limitBps: 100, expectRevert: true }), "blocked sniper swaps as itself");

  const fg1 = await feeGrowth();
  const q128 = 1n << 128n;
  const lp0 = ((fg1.g0 - fg0.g0) * fg0.L) / q128; // ntUSD base units, 6 decimals
  const lp1 = ((fg1.g1 - fg0.g1) * fg0.L) / q128; // ntETH base units, 18 decimals
  notes.push(`LP fees earned over the run, from pool fee growth: ${fmt(lp0, 6, 6)} ntUSD and ${fmt(lp1, 18, 8)} ntETH`);
  console.log(notes[notes.length - 1]);
  save();
  console.log(`done; results in deployments/sepolia-demo.json`);
}

main().catch((err) => {
  save();
  console.error(redact(err));
  process.exit(1);
});
