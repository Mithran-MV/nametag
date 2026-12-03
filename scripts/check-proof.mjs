#!/usr/bin/env node
// Re-checks docs/PROOF.md and the README against Sepolia and this repo. Needs no keys: it reads the public
// RPC named in deployments/sepolia.json. Exit 0 when every check passes, 1 otherwise.
//
//   node scripts/check-proof.mjs            the checks below
//   node scripts/check-proof.mjs --rerun    also re-runs the simulation and compares its output byte for byte
//
// Checks:
//  1. Every transaction linked in PROOF.md has a receipt with the claimed status: success, or reverted when
//     its line says "status 0". This checks the status only; checks 2 to 4 check what some of them did.
//  2. Each swap in the tier table has the hook's `SwapPriced` event with the tier and fee the table gives.
//  3. Each reverted transaction, replayed now from its own sender with its own calldata (`eth_call`, no
//     transaction), still reverts with the hook's `AgentBlocked` for a node the hook reports blocked.
//  4. The prune of `sniper`: each listed transaction was sent by the keeper to our resolver (or to the hook,
//     for `refresh`) and clears the key its line names on `sniper.nametag.eth`; those keys read back empty
//     through the Universal Resolver now.
//  5. Every contract linked with #code has code on Sepolia.
//  6. The live hook's params() equal the parameters the simulation ran with, and the live pool's liquidity
//     equals the simulated pools' (and the number PROOF.md states); the live hook reports `sniper` blocked.
//  7. The simulation numbers in PROOF.md and the README, and the chart, are exactly what scripts/sim-report.mjs
//     renders from sim/results.jsonl.
//  8. Every line-anchored permalink in the README points at a commit on your local origin/main (run
//     `git fetch` first), the first anchored line names the symbol in the link's text, and a range ends on
//     a closing brace. It does not check that the README's sentence describes that code.
//
// Not checked: amounts, LP fees and block numbers in PROOF.md's prose, and the numbers in its "Numbers"
// section outside the simulation block.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, decodeAbiParameters, decodeErrorResult, decodeFunctionData, encodeFunctionData, getAddress, http, namehash, parseAbi, parseEventLogs, stringToBytes, toHex } from "viem";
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
  "function refresh(bytes32 node)",
  "event SwapPriced(bytes32 indexed node, uint8 tier, uint24 fee, uint128 amount0)",
  "error AgentBlocked(bytes32 node)",
]);
const managerAbi = parseAbi(["error WrappedError(address target, bytes4 selector, bytes reason, bytes details)"]);
const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)", "function text(bytes32 node, string key) view returns (string)"]);
const universalResolverAbi = parseAbi(["function resolve(bytes name, bytes data) view returns (bytes result, address resolver)"]);
const TIERS = ["ANON", "PROBATION", "VERIFIED", "TRUSTED"]; // the hook's enum order
const SNIPER = "sniper.nametag.eth";

function dnsEncode(name) {
  const out = [];
  for (const label of name.split(".")) {
    const bytes = stringToBytes(label);
    out.push(bytes.length, ...bytes);
  }
  out.push(0);
  return toHex(new Uint8Array(out));
}

/** The ENSIP-25 key for an ERC-8004 agent: agent-registration[<ERC-7930 address of the registry>][<agentId>]. */
function registrationKey(chainId, registry, agentId) {
  const ref = BigInt(chainId).toString(16);
  const refHex = ref.length % 2 ? `0${ref}` : ref;
  const byte = (n) => n.toString(16).padStart(2, "0");
  const addr = getAddress(registry).slice(2).toLowerCase();
  return `agent-registration[0x00010000${byte(refHex.length / 2)}${refHex}${byte(addr.length / 2)}${addr}][${agentId}]`;
}

async function resolveText(name, key) {
  const data = encodeFunctionData({ abi: resolverAbi, functionName: "text", args: [namehash(name), key] });
  try {
    const [r] = await client.readContract({ address: deployments.ens.universalResolver, abi: universalResolverAbi, functionName: "resolve", args: [dnsEncode(name), data] });
    return r === "0x" ? "" : decodeAbiParameters([{ type: "string" }], r)[0];
  } catch (e) {
    if (/revert/i.test(String(e?.shortMessage ?? e?.message))) return ""; // no record or no resolver
    throw e;
  }
}

/** The hook's error inside v4's WrappedError, from a failed eth_call. */
function hookError(e) {
  let data;
  for (let c = e; c; c = c.cause) if (typeof c.data === "string" && c.data.startsWith("0x")) data = c.data;
  if (!data) return undefined;
  try {
    const outer = decodeErrorResult({ abi: managerAbi, data });
    return decodeErrorResult({ abi: hookAbi, data: outer.args[2] });
  } catch {
    return undefined;
  }
}
const stateViewAbi = parseAbi(["function getLiquidity(bytes32 poolId) view returns (uint128)"]);

// ---------------------------------------------------------------- 1, 5: PROOF.md links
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

// ---------------------------------------------------------------- 2, 3, 4: what the transactions did
async function checkEffects() {
  console.log("What PROOF.md's transactions did");
  const lines = proof.split("\n");
  const txOf = (line) => line.match(/sepolia\.etherscan\.io\/tx\/(0x[0-9a-fA-F]{64})/)?.[1];

  // 2. the tier table
  const rows = lines.filter((l) => /^\| (ANON|PROBATION|VERIFIED|TRUSTED)\b/.test(l) && txOf(l));
  if (rows.length !== 4) fail(`the tier table has ${rows.length} swap rows, not 4`);
  for (const row of rows) {
    const tier = row.match(/^\| (\w+)/)[1];
    const fee = Number(row.match(/\| ([\d,]+) \(/)?.[1]?.replace(/,/g, ""));
    const r = await client.getTransactionReceipt({ hash: txOf(row) });
    const [priced] = parseEventLogs({ abi: hookAbi, eventName: "SwapPriced", logs: r.logs.filter((l) => l.address.toLowerCase() === pool.hook.toLowerCase()) });
    if (priced && TIERS[priced.args.tier] === tier && priced.args.fee === fee) pass(`${tier} swap: SwapPriced says ${tier}, fee ${fee}`);
    else fail(`${tier} row: SwapPriced says ${priced ? `${TIERS[priced.args.tier]}, fee ${priced.args.fee}` : "nothing"}, the table ${tier}, fee ${fee}`);
  }

  // 3. the refusal, replayed now
  const reverted = lines.filter((l) => /status 0\b/.test(l)).flatMap((l) => [...l.matchAll(/sepolia\.etherscan\.io\/tx\/(0x[0-9a-fA-F]{64})/g)].map((m) => m[1]));
  if (reverted.length === 0) fail("PROOF.md links no refused transaction");
  for (const hash of reverted) {
    const tx = await client.getTransaction({ hash });
    try {
      await client.call({ account: tx.from, to: tx.to, data: tx.input, gas: 2_000_000n });
      fail(`${hash.slice(0, 10)}…: replayed now, it does not revert`);
    } catch (e) {
      const inner = hookError(e);
      const node = inner?.errorName === "AgentBlocked" ? inner.args[0] : undefined;
      const blocked = node && (await client.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [node] })).blocked;
      if (blocked) pass(`${hash.slice(0, 10)}…: replayed now from ${tx.from}, it still reverts AgentBlocked(${node.slice(0, 10)}…), a blocked node`);
      else fail(`${hash.slice(0, 10)}…: replayed now, it reverts with ${inner ? inner.errorName : redact(e)}`);
    }
  }

  // 4. the prune
  const start = lines.findIndex((l) => l.startsWith(`On \`AgentBlocked\` it pruned \`${SNIPER}\``));
  const sniper = deployments.nametag.agents.sniper;
  const regKey = registrationKey(deployments.chainId, deployments.erc8004.identityRegistry, sniper.agentId);
  const wants = [
    [/the ENSIP-25 link/, { fn: "setText", key: regKey }],
    [/cleared `agent-context`/, { fn: "setText", key: "agent-context" }],
    [/called `refresh`/, { fn: "refresh" }],
    [/clearing `agent-endpoint\[mcp\]`/, { fn: "setText", key: "agent-endpoint[mcp]" }],
  ];
  const list = start < 0 ? [] : lines.slice(start + 1, lines.indexOf("", start + 2));
  for (const [re, want] of wants) {
    const line = list.find((l) => re.test(l));
    const hash = line && txOf(line);
    if (!hash) {
      fail(`the prune list has no transaction for ${re}`);
      continue;
    }
    const tx = await client.getTransaction({ hash });
    const fromKeeper = getAddress(tx.from) === getAddress(deployments.nametag.keeper.account);
    let ok = false;
    if (want.fn === "refresh") {
      const call = decodeFunctionData({ abi: hookAbi, data: tx.input });
      ok = getAddress(tx.to) === getAddress(pool.hook) && call.functionName === "refresh" && call.args[0] === namehash(SNIPER);
    } else {
      const call = decodeFunctionData({ abi: resolverAbi, data: tx.input });
      ok = getAddress(tx.to) === getAddress(deployments.nametag.parent.resolver) && call.functionName === "setText" && call.args[0] === dnsEncode(SNIPER) && call.args[1] === want.key && call.args[2] === "";
    }
    if (ok && fromKeeper) pass(`${hash.slice(0, 10)}…: the keeper ${want.fn === "refresh" ? `called refresh(${SNIPER})` : `cleared ${want.key.startsWith("agent-registration") ? "the ENSIP-25 link" : want.key} on ${SNIPER}`}`);
    else fail(`${hash.slice(0, 10)}…: not the keeper's ${want.fn}${want.key ? ` of ${want.key}` : ""} on ${SNIPER} (sender is the keeper: ${fromKeeper})`);
  }
  // A control read: an empty answer must not come from a broken read path.
  if ((await resolveText(deployments.nametag.agents.steady.name, "agent-endpoint[mcp]")) !== "") pass("control: steady's agent-endpoint[mcp] reads back set");
  else fail("control: steady's agent-endpoint[mcp] reads back empty, so empty reads prove nothing");
  for (const key of [regKey, "agent-context", "agent-endpoint[mcp]"]) {
    const v = await resolveText(SNIPER, key);
    const label = key.startsWith("agent-registration") ? "ENSIP-25 link" : key;
    if (v === "") pass(`${SNIPER} ${label} reads back empty through the Universal Resolver`);
    else fail(`${SNIPER} ${label} reads back "${v.slice(0, 40)}"`);
  }
}

// ---------------------------------------------------------------- 6: live parameters and liquidity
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

// ---------------------------------------------------------------- 7: simulation numbers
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
  console.log("Re-running the simulation (forge script, local, a few minutes)");
  const before = read("sim/results.jsonl");
  let after;
  try {
    execFileSync("npm", ["run", "--silent", "sim:run"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    after = read("sim/results.jsonl");
  } finally {
    writeFileSync(new URL("sim/results.jsonl", root), before); // the committed file stays as it was
  }
  if (after === before) pass("the re-run reproduced sim/results.jsonl byte for byte");
  else fail("the re-run gave a different sim/results.jsonl");
}

// ---------------------------------------------------------------- 8: README permalinks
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
      fail(`${where}: commit not on your origin/main (run \`git fetch\`), or no such file there`);
      continue;
    }
    const lines = text.split("\n");
    const first = Number(a), last = Number(b ?? a);
    if (last < first || last > lines.length) fail(`${where}: lines out of range (${lines.length} lines)`);
    else if (!lines[first - 1].includes(symbol)) fail(`${where}: line ${first} does not name \`${symbol}\``);
    else if (b && !lines[last - 1].trim().startsWith("}")) fail(`${where}: the range does not end on a closing brace`);
    else pass(`\`${symbol}\` at ${where}`);
  }
}

// ---------------------------------------------------------------- run
const runs = load();
if (process.argv.includes("--rerun")) rerun();
await checkLinks();
await checkEffects();
await checkLive(runs);
checkSim(load());
checkPermalinks();
console.log(`\n${passes} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
