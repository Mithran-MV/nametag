#!/usr/bin/env node
// Re-checks docs/PROOF.md and the README against Sepolia and this repo. Needs no keys: it reads the public
// RPC named in deployments/sepolia.json. Exit 0 when every check passes, 1 otherwise.
//
//   node scripts/check-proof.mjs            the checks below
//   node scripts/check-proof.mjs --rerun    also re-runs the simulation and compares its output byte for byte
//
// Checks:
//  1. Every transaction linked in PROOF.md has a receipt with the claimed status: success, or reverted when
//     its line says "status 0".
//  2. Every contract linked with #code has code on Sepolia.
//  3. The live hook's params() equal the parameters the simulation ran with, and the live pool's liquidity
//     equals the simulated pools' (and the number PROOF.md states).
//  4. The simulation numbers in PROOF.md and the README, and the chart, are exactly what scripts/sim-report.mjs
//     renders from sim/results.jsonl.
//  5. Every line-anchored permalink in the README points at a commit on origin/main, at lines that exist,
//     and the first anchored line names the symbol in the link's text.
//  6. The refusal still holds: the live hook reports `sniper` as blocked.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createPublicClient, http, namehash, parseAbi } from "viem";
import { sepolia } from "viem/chains";

import { CHART, PROOF_END, PROOF_START, README_END, README_START, load, render } from "./sim-report.mjs";

const root = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const deployments = JSON.parse(read("deployments/sepolia.json"));
const pool = deployments.nametag.pool;
const client = createPublicClient({ chain: sepolia, transport: http(deployments.publicRpc, { retryCount: 4, retryDelay: 1_500 }) });
const redact = (e) => String(e?.shortMessage ?? e?.message ?? e).split("\n")[0].replace(/https?:\/\/\S+/g, "<rpc>");

const failures = [];
let passes = 0;
const pass = (msg) => { passes++; console.log(`  ok   ${msg}`); };
const fail = (msg) => { failures.push(msg); console.log(`  FAIL ${msg}`); };

async function inBatches(items, size, fn) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

const hookAbi = parseAbi([
  "struct Params { uint24 feeAnon; uint24 feeBase; uint24 feeTrusted; uint32 W; uint16 thetaBps; uint8 K; uint32 M; int32 GOOD; int32 FLOOR; int32 REWARD; int32 PENALTY; int32 scoreMax; uint32 C; uint32 R; uint128 minAmount0; }",
  "struct AgentInfo { address account; uint256 agentId; bool enrolled; bool blocked; int32 score; uint32 graded; uint128 allowance0; uint128 pending0; }",
  "function params() view returns (Params)",
  "function agentOf(bytes32 node) view returns (AgentInfo)",
]);
const stateViewAbi = parseAbi(["function getLiquidity(bytes32 poolId) view returns (uint128)"]);

// ---------------------------------------------------------------- 1, 2: PROOF.md links
const proof = read("docs/PROOF.md");
async function checkLinks() {
  console.log("PROOF.md transactions and contracts");
  const txs = new Map(); // hash => expected status
  for (const line of proof.split("\n")) {
    for (const m of line.matchAll(/sepolia\.etherscan\.io\/tx\/(0x[0-9a-fA-F]{64})/g)) {
      txs.set(m[1].toLowerCase(), /status 0\b/.test(line) ? "reverted" : "success");
    }
  }
  const codeLinks = new Set([...proof.matchAll(/sepolia\.etherscan\.io\/address\/(0x[0-9a-fA-F]{40})#code/g)].map((m) => m[1]));
  if (txs.size === 0) fail("no transaction links found in PROOF.md");
  let ok = 0;
  await inBatches([...txs], 4, async ([hash, want]) => {
    try {
      const r = await client.getTransactionReceipt({ hash });
      if (r.status === want) ok++;
      else fail(`${hash}: status ${r.status}, PROOF.md says ${want}`);
    } catch (e) {
      fail(`${hash}: no receipt (${redact(e)})`);
    }
  });
  if (ok === txs.size) pass(`${ok} transactions have the receipt status PROOF.md gives (${[...txs.values()].filter((s) => s === "reverted").length} reverted on purpose)`);
  for (const address of codeLinks) {
    const code = await client.getCode({ address });
    if (code && code !== "0x") pass(`${address} has code`);
    else fail(`${address}: no code on Sepolia`);
  }
}

// ---------------------------------------------------------------- 3: live parameters and liquidity
async function checkLive(runs) {
  console.log("Live hook and pool against the simulation");
  const live = await client.readContract({ address: pool.hook, abi: hookAbi, functionName: "params" });
  const sim = runs[0].run.params;
  const keys = Object.keys(sim);
  const differ = keys.filter((k) => String(live[k]) !== String(sim[k]));
  if (differ.length === 0 && keys.length === 15) pass(`the hook's 15 live parameters equal the simulation's`);
  else fail(`live params differ from the simulation's: ${differ.join(", ") || "parameter count"}`);
  const mixed = runs.filter((r) => JSON.stringify(r.run.params) !== JSON.stringify(sim));
  if (mixed.length) fail(`${mixed.length} simulation runs used other parameters`);

  const liquidity = await client.readContract({ address: deployments.uniswap.stateView, abi: stateViewAbi, functionName: "getLiquidity", args: [pool.poolId] });
  const stated = proof.match(/returns (\d{10,})/)?.[1];
  const simulated = new Set(runs.map((r) => r.run.liquidity));
  if (simulated.size === 1 && String(liquidity) === [...simulated][0] && String(liquidity) === stated) {
    pass(`live pool liquidity ${liquidity} equals the simulated pools' and PROOF.md's`);
  } else {
    fail(`liquidity: live ${liquidity}, simulated ${[...simulated].join("/")}, PROOF.md ${stated}`);
  }
  const sqrt = new Set(runs.map((r) => r.run.config.sqrtPriceX96));
  if (sqrt.size === 1 && [...sqrt][0] === String(pool.sqrtPriceX96)) pass("the simulation starts at the live pool's start price");
  else fail("the simulation's start price is not deployments/sepolia.json's");

  const sniper = await client.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [namehash("sniper.nametag.eth")] });
  if (sniper.blocked) pass("sniper.nametag.eth is blocked in the live hook");
  else fail("sniper.nametag.eth is not blocked in the live hook");
}

// ---------------------------------------------------------------- 4: simulation numbers
function checkSim(runs) {
  console.log("Simulation numbers");
  const { block, readme, svg } = render(runs);
  for (const [file, text, start, end, want] of [["PROOF.md", proof, PROOF_START, PROOF_END, block], ["README.md", read("README.md"), README_START, README_END, readme]]) {
    const i = text.indexOf(start);
    const j = text.indexOf(end);
    if (i < 0 || j < i) fail(`${file} has no simulation block`);
    else if (text.slice(i, j + end.length) === want) pass(`${file}'s simulation block is exactly what sim/results.jsonl renders`);
    else fail(`${file}'s simulation block differs from sim/results.jsonl: run \`node scripts/sim-report.mjs\``);
  }
  if (read(CHART) === svg) pass(`${CHART} is exactly what sim/results.jsonl renders`);
  else fail(`${CHART} differs from sim/results.jsonl: run \`node scripts/sim-report.mjs\``);
}

function rerun() {
  console.log("Re-running the simulation (forge script, local, about a minute)");
  const before = read("sim/results.jsonl");
  execFileSync("npm", ["run", "--silent", "sim:run"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  if (read("sim/results.jsonl") === before) pass("the re-run reproduced sim/results.jsonl byte for byte");
  else fail("the re-run changed sim/results.jsonl (see git diff)");
}

// ---------------------------------------------------------------- 5: README permalinks
function checkPermalinks() {
  console.log("README permalinks");
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const readme = read("README.md");
  const links = [...readme.matchAll(/\[`([^`]+)`[^\]]*\]\(https:\/\/github\.com\/Mithran-MV\/nametag\/blob\/([0-9a-f]{40})\/([^#)]+)#L(\d+)(?:-L(\d+))?\)/g)];
  if (links.length === 0) fail("the README has no line-anchored permalinks");
  for (const [, symbol, sha, path, a, b] of links) {
    const where = `${path}#L${a}${b ? `-L${b}` : ""} @ ${sha.slice(0, 7)}`;
    let text;
    try {
      git(["merge-base", "--is-ancestor", sha, "origin/main"]);
      text = git(["show", `${sha}:${path}`]);
    } catch {
      fail(`${where}: commit not on origin/main, or no such file there`);
      continue;
    }
    const lines = text.split("\n");
    const first = Number(a), last = Number(b ?? a);
    if (last < first || last > lines.length) fail(`${where}: lines out of range (${lines.length} lines)`);
    else if (!lines[first - 1].includes(symbol)) fail(`${where}: line ${first} does not name \`${symbol}\``);
    else pass(`\`${symbol}\` at ${where}`);
  }
}

// ---------------------------------------------------------------- run
const runs = load();
if (process.argv.includes("--rerun")) rerun();
await checkLinks();
await checkLive(runs);
checkSim(load());
checkPermalinks();
console.log(`\n${passes} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
