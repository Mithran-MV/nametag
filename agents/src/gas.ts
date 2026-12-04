import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  http,
  keccak256,
  maxUint256,
  namehash,
  pad,
  parseAbi,
  parseEther,
  toHex,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { foundry } from "viem/chains";

import { hookAbi, stateViewAbi, swapTestAbi, tokenAbi } from "./abi.ts";

/**
 * Gas per swap on Sepolia's own gas schedule, for the README and docs/PROOF.md.
 *
 * Starts a local anvil fork of Sepolia (anvil's default hardfork matches Sepolia's live gas schedule;
 * docs/FACTS.md) and sends real transactions on it: the same ntUSD sell through the live Nametag pool, once
 * per case, and through a plain 0.30% v4 pool with no hook that this script creates on the fork with the
 * same tokens, price and liquidity. The difference is what the hook adds. Each number is a receipt's
 * `gasUsed`, the whole transaction (21k base, calldata, PoolSwapTest, PoolManager, the hook, both tokens).
 *
 * Keyless: the fork impersonates the agents' accounts and nothing is sent to Sepolia. It also reads the
 * receipts of the swaps docs/PROOF.md lists, from Sepolia itself.
 *
 *   npm run gas                  # fork at Sepolia's latest block
 *   npm run gas -- --block N     # fork at block N, to replay a published run (needs an archive RPC_URL)
 *
 * It forks `RPC_URL` if set, else the public endpoint in deployments/sepolia.json, which serves only recent
 * state. anvil's own errors can include the URL, so use one without a key in it when you share output.
 */

const d = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
/** A port nothing listens on, so the script never talks to another local node by mistake. */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      const port = typeof a === "object" && a ? a.port : 0;
      srv.close(() => resolve(port));
    });
  });
}
const PORT = await freePort();
const RPC = `http://127.0.0.1:${PORT}`;
const TIERS = ["ANON", "PROBATION", "VERIFIED", "TRUSTED"] as const;
const MIN_SQRT_PRICE = 4295128739n;
const USD = 1_000_000n; // ntUSD has 6 decimals
const PROBATION_NAME = "e2e-d2605597.nametag.eth"; // a visitor name the browser test enrolled from its own wallet

const managerAbi = parseAbi([
  "function initialize((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, uint160 sqrtPriceX96) returns (int24)",
]);
const liquidityTestAbi = parseAbi([
  "function modifyLiquidity((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, (int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt) params, bytes hookData) payable returns (int256)",
]);

type Key = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
const p = d.nametag.pool;
const hooked: Key = { currency0: p.currency0, currency1: p.currency1, fee: p.fee, tickSpacing: p.tickSpacing, hooks: p.hook };
const plain: Key = { ...hooked, fee: 3000, hooks: "0x0000000000000000000000000000000000000000" };
const poolId = (k: Key): Hex =>
  keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks],
    ),
  );

const acct = {
  anon: d.nametag.accounts.anon as Address,
  mover: d.nametag.accounts.mover as Address,
  steady: d.nametag.agents.steady.account as Address,
  steady2: d.nametag.agents["steady-2"].account as Address,
  sniper: d.nametag.agents.sniper.account as Address,
  lp: "0x1000000000000000000000000000000000000001" as Address, // a fresh address that seeds the plain pool
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function startFork(block?: string): Promise<ChildProcess> {
  const args = ["--fork-url", process.env.RPC_URL || d.publicRpc, "--chain-id", "31337", "--port", String(PORT), "--silent", "--retries", "10", "--fork-retry-backoff", "1000", "--steps-tracing"];
  if (block) args.push("--fork-block-number", block);
  const child = spawn("anvil", args, { stdio: ["ignore", "ignore", "inherit"] });
  child.on("error", (e) => {
    console.error(`could not start anvil (install Foundry): ${e.message}`);
    process.exit(1);
  });
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      if (r.ok) {
        const { result } = (await r.json()) as { result?: string };
        if (result !== "0x7a69") throw new Error(`the node on port ${PORT} is not this script's fork (chain id ${result})`);
        return child;
      }
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error("anvil did not start within 60 s");
}

const test = createTestClient({ chain: foundry, mode: "anvil", transport: http(RPC, { timeout: 120_000 }) });
const fork = createPublicClient({ chain: foundry, transport: http(RPC, { timeout: 120_000 }) });
const wallet = createWalletClient({ chain: foundry, transport: http(RPC, { timeout: 120_000 }) });
const sepolia = createPublicClient({ transport: http(d.publicRpc) });

/** Sets an ERC20 balance on the fork: OpenZeppelin's `_balances` is storage slot 0 in TestToken. */
async function setTokenBalance(token: Address, who: Address, amount: bigint) {
  const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [who, 0n]));
  await test.setStorageAt({ address: token, index: slot, value: pad(toHex(amount), { size: 32 }) });
  const got = await fork.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [who] });
  if (got !== amount) throw new Error(`balance slot for ${token} is not slot 0`);
}

async function ready(who: Address) {
  await test.impersonateAccount({ address: who });
  await test.setBalance({ address: who, value: parseEther("100") });
  await setTokenBalance(p.ntUSD, who, 10_000_000n * USD);
  await setTokenBalance(p.ntETH, who, parseEther("10000"));
}

type Sent = { hash: Hex };
async function send(from: Address, address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[], gas = 3_000_000n): Promise<Sent> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hash = await wallet.writeContract({ account: from, address, abi: abi as any, functionName, args: args as any, gas, chain: foundry });
  return { hash };
}
const receipt = (s: Sent) => fork.waitForTransactionReceipt({ hash: s.hash, timeout: 120_000 });

function swapArgs(key: Key, usd: bigint, identity?: Hex) {
  return [
    key,
    { zeroForOne: true, amountSpecified: -usd, sqrtPriceLimitX96: MIN_SQRT_PRICE + 1n },
    { takeClaims: false, settleUsingBurn: false },
    identity ? encodeAbiParameters([{ type: "bytes32" }], [identity]) : "0x",
  ] as const;
}
const swap = (from: Address, key: Key, usd: bigint, identity?: Hex) => send(from, d.uniswap.poolSwapTest, swapTestAbi, "swap", swapArgs(key, usd, identity));

type Read = { gas: bigint; ok: boolean; tier?: string; fee?: number; graded: number; writes?: string };
function read(r: TransactionReceipt): Read {
  const out: Read = { gas: r.gasUsed, ok: r.status === "success", graded: 0 };
  for (const log of r.logs) {
    if (log.address.toLowerCase() !== p.hook.toLowerCase()) continue;
    try {
      const e = decodeEventLog({ abi: hookAbi, data: log.data, topics: log.topics });
      if (e.eventName === "SwapPriced") {
        out.tier = TIERS[Number(e.args.tier)];
        out.fee = Number(e.args.fee);
      }
      if (e.eventName === "Graded") out.graded++;
    } catch {
      // another event
    }
  }
  return out;
}

/**
 * The transaction's storage writes, from the fork's opcode trace: how many SSTOREs, how many cost 20,000
 * gas or more (writes to an empty slot; changing a used slot costs at most a few thousand), and their gas.
 */
async function storageWrites(hash: Hex): Promise<string> {
  const t = (await fork.request({
    method: "debug_traceTransaction" as never,
    params: [hash, { disableStorage: true, disableMemory: true, disableStack: true }] as never,
  })) as { structLogs: { op: string; gasCost: number }[] };
  if (!t.structLogs?.length) throw new Error(`no opcode trace for ${hash}: start anvil with --steps-tracing`);
  let n = 0;
  let fresh = 0;
  let gas = 0;
  let freshGas = 0;
  for (const l of t.structLogs) {
    if (l.op !== "SSTORE") continue;
    n++;
    gas += l.gasCost;
    if (l.gasCost >= 20_000) {
      fresh++;
      freshGas += l.gasCost;
    }
  }
  const f = (x: number) => x.toLocaleString("en-US");
  return `${n} for ${f(gas)}${fresh ? `; ${fresh} to empty slots for ${f(freshGas)}` : ""}`;
}

async function measure(s: Sent): Promise<Read> {
  const r = read(await receipt(s));
  r.writes = await storageWrites(s.hash);
  return r;
}

/** Grades every trade already queued on the live pool, so a measured swap grades only what this script queued. */
async function drainQueue(W: number) {
  for (let round = 0; round < 5; round++) {
    const pending = await fork.readContract({ address: p.hook, abi: hookAbi, functionName: "pendingCount" });
    if (pending === 0n) return;
    for (let i = 0; i <= W; i++) await receipt(await send(acct.mover, p.hook, hookAbi, "checkpoint", []));
    await receipt(await send(acct.mover, p.hook, hookAbi, "grade", [64n]));
  }
  throw new Error("the hook's queue did not drain");
}

const fmt = (n: bigint) => n.toLocaleString("en-US");
const plus = (n: bigint, base: bigint) => `+${fmt(n - base)} (+${Number(((n - base) * 1000n) / base) / 10}%)`;

async function main() {
  const anvil = await startFork(arg("--block"));
  try {
    const block = await fork.getBlockNumber();
    const params = await fork.readContract({ address: p.hook, abi: hookAbi, functionName: "params" });
    const W = Number(params.W);
    const K = Number(params.K);
    const R = Number(params.R);

    for (const who of Object.values(acct)) await ready(who);
    const probationNode = namehash(PROBATION_NAME);
    const probationInfo = await fork.readContract({ address: p.hook, abi: hookAbi, functionName: "agentOf", args: [probationNode] });
    await ready(probationInfo.account);
    for (const who of [...Object.values(acct), probationInfo.account])
      for (const token of [p.ntUSD, p.ntETH] as Address[]) {
        await receipt(await send(who, token, tokenAbi, "approve", [d.uniswap.poolSwapTest, maxUint256]));
        if (who === acct.lp) await receipt(await send(who, token, tokenAbi, "approve", [d.uniswap.poolModifyLiquidityTest, maxUint256]));
      }

    // The plain pool: same tokens, the live pool's price and liquidity, full range, no hook.
    const [sqrtPriceX96] = await fork.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [p.poolId] });
    const liquidity = await fork.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getLiquidity", args: [p.poolId] });
    await receipt(await send(acct.lp, d.uniswap.poolManager, managerAbi, "initialize", [plain, sqrtPriceX96]));
    const edge = Math.floor(887272 / p.tickSpacing) * p.tickSpacing;
    await receipt(await send(acct.lp, d.uniswap.poolModifyLiquidityTest, liquidityTestAbi, "modifyLiquidity", [plain, { tickLower: -edge, tickUpper: edge, liquidityDelta: liquidity, salt: pad("0x0") }, "0x"]));
    const plainLiquidity = await fork.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getLiquidity", args: [poolId(plain)] });
    if (plainLiquidity !== liquidity) throw new Error("the plain pool's liquidity does not match the live pool's");

    // Warm both pools once (a pool's first swap writes fee-growth slots from zero), then empty the hook's queue.
    await receipt(await swap(acct.mover, plain, 100n * USD));
    await receipt(await swap(acct.mover, hooked, 100n * USD));
    await drainQueue(W);

    const rows: { case: string; r: Read; base?: bigint }[] = [];
    const plain100 = await measure(await swap(acct.anon, plain, 100n * USD));
    const plain300 = await measure(await swap(acct.anon, plain, 300n * USD));

    rows.push({ case: "No name, first swap in its block (records the block's open price)", r: await measure(await swap(acct.anon, hooked, 100n * USD)), base: plain100.gas });
    // A second swap in the same block: mine two transactions together.
    await test.setAutomine(false);
    const first = await swap(acct.mover, hooked, 100n * USD);
    const second = await swap(acct.anon, hooked, 100n * USD);
    await test.mine({ blocks: 1 });
    await test.setAutomine(true);
    await receipt(first);
    rows.push({ case: "No name, later swap in the same block", r: await measure(second), base: plain100.gas });

    rows.push({ case: `Name tag, ${PROBATION_NAME} (queued for grading)`, r: await measure(await swap(probationInfo.account, hooked, 100n * USD, probationNode)), base: plain100.gas });
    rows.push({ case: "Name tag, steady-2 inside its allowance (queued)", r: await measure(await swap(acct.steady2, hooked, 100n * USD, namehash("steady-2.nametag.eth"))), base: plain100.gas });
    rows.push({ case: "Name tag, steady selling 300 ntUSD (queued)", r: await measure(await swap(acct.steady, hooked, 300n * USD, namehash("steady.nametag.eth"))), base: plain300.gas });
    const blocked = await measure(await swap(acct.sniper, hooked, 100n * USD, namehash("sniper.nametag.eth")));
    rows.push({ case: "Blocked name, sniper (reverts AgentBlocked, nothing swapped)", r: blocked });

    // Empty blocks close the three queued trades' windows (a checkpoint would grade them itself); the next
    // swap records the closing price and grades them, up to K per swap.
    await test.mine({ blocks: W + 1 });
    rows.push({ case: `No name, grading the queued trades (up to K = ${K})`, r: await measure(await swap(acct.anon, hooked, 100n * USD)), base: plain100.gas });

    // The swaps docs/PROOF.md lists, read from Sepolia itself.
    const recorded: [string, Hex][] = [
      ["ANON, anon sells 150 ntUSD", "0xe866babd9c785010d5b36fcfb61b89aa42df86f0af50ec5b762842ab101bdf0b"],
      ["PROBATION, steady sells 200 ntUSD", "0xfeb4626799dd760ce8d224d55bf37d4930bcbbea5c9f9929a9766c456484bee4"],
      ["VERIFIED, steady sells 300 ntUSD", "0x184b3fbc729c0ce33458daabaaf347e17891648d4a568a5a17345536da48eef9"],
      ["TRUSTED, steady buys 50 ntUSD", "0x57b675a253e09522aca0476543d7f5ab7dc1288fb8df3a7fb760f3c1540e8487"],
      ["ANON, a visitor's own wallet sells 100 ntUSD", "0xd220780faa4247994fadc879b7a6db851d0dd1f93a299ca0228ee2af4b886b85"],
    ];
    const live: [string, Read][] = [];
    for (const [label, hash] of recorded) live.push([label, read(await sepolia.getTransactionReceipt({ hash }))]);

    console.log(`\nGas per swap on a fork of Sepolia at block ${block} (anvil, Sepolia's gas schedule), each case its own transaction. Hook params: W = ${W}, K = ${K}, R = ${R}.`);
    console.log(`Plain 0.30% v4 pool, no hook, same tokens, price and liquidity: ${fmt(plain100.gas)} for 100 ntUSD, ${fmt(plain300.gas)} for 300 ntUSD; storage writes ${plain100.writes}.\n`);
    console.log("| Swap | Tier · fee | Graded in it | Gas | Hook adds | Storage writes (SSTOREs) |");
    console.log("|---|---|---|---|---|---|");
    for (const { case: c, r, base } of rows) {
      const tier = r.ok ? `${r.tier} · ${r.fee}` : "reverted";
      console.log(`| ${c} | ${tier} | ${r.graded} | ${fmt(r.gas)} | ${base === undefined ? "n/a" : plus(r.gas, base)} | ${r.writes} |`);
    }
    console.log("\nRecorded on Sepolia (docs/PROOF.md):\n");
    console.log("| Swap | Tier · fee | Graded in it | Gas |");
    console.log("|---|---|---|---|");
    for (const [label, r] of live) console.log(`| ${label} | ${r.tier} · ${r.fee} | ${r.graded} | ${fmt(r.gas)} |`);
  } finally {
    anvil.kill();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
