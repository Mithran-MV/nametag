import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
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
 * Gas per swap on Sepolia's own gas schedule, for the README and docs/PROOF.md ("Gas per swap").
 *
 * Starts a local anvil fork of Sepolia (anvil's default hardfork matched Sepolia's gas on the checks in
 * docs/FACTS.md) and sends real transactions on it: ntUSD sells through the live Nametag pool, one case per
 * transaction, and the same sells through a plain 0.30% v4 pool with no hook that this script creates on the
 * fork with the same tokens, price and liquidity. The difference is what the hook adds. Each number is a
 * receipt's `gasUsed`, the whole transaction (21k base, calldata, PoolSwapTest, PoolManager, the hook, both
 * tokens), with the transaction's storage writes counted from the fork's opcode trace.
 *
 * Two worst cases need a record in a state no live name is in today, so the script sets it on the fork, to
 * exactly what the hook itself would leave, and reads it back through `agentOf`: a new name's record (no
 * allowance, nothing pending, as `enroll` leaves it), and a score one toxic grade above the blocking floor.
 *
 * Keyless: the fork impersonates the agents' accounts and nothing is sent to Sepolia. It also reads the
 * receipts of the swaps docs/PROOF.md lists, from Sepolia itself.
 *
 *   npm run gas                  # fork at Sepolia's latest block
 *   npm run gas -- --block N     # fork at block N, to replay a published run (needs an archive RPC_URL)
 *
 * It forks `RPC_URL` if set, through a local relay so the URL never reaches anvil's command line or its
 * errors; else the public endpoint in deployments/sepolia.json, which serves only recent state.
 */

const d = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
const TIERS = ["ANON", "PROBATION", "VERIFIED", "TRUSTED"] as const;
const MIN_SQRT_PRICE = 4295128739n;
const USD = 1_000_000n; // ntUSD has 6 decimals
// Two visitor names the browser test enrolled from their own wallets.
const PROBATION_NAME = "e2e-d2605597.nametag.eth";
const NEW_NAME = "e2e-aeb15b35.nametag.eth"; // its record is set on the fork; see the header
// NametagHook storage (`forge inspect NametagHook storageLayout`): `_agents` is slot 4, `nodeToIdx` slot 5;
// an Agent record is 5 slots: allowance0 and pending0 share its slot 3, score is an int32 at byte 21 of slot 1.
const AGENTS_SLOT = 4n;
const NODE_TO_IDX_SLOT = 5n;
const AGENT_SLOTS = 5n;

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
const node = {
  steady: namehash("steady.nametag.eth"),
  steady2: namehash("steady-2.nametag.eth"),
  sniper: namehash("sniper.nametag.eth"),
  probation: namehash(PROBATION_NAME),
  fresh: namehash(NEW_NAME),
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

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

/** Where anvil forks from. A keyed RPC_URL stays in this process: anvil gets a local relay's address. */
async function forkSource(): Promise<{ url: string; relay?: Server }> {
  const upstream = process.env.RPC_URL;
  if (!upstream) return { url: d.publicRpc };
  const port = await freePort();
  const relay = createHttpServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    try {
      const r = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(chunks) });
      res.writeHead(r.status, { "content-type": "application/json" });
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch {
      res.writeHead(502);
      res.end();
    }
  });
  await new Promise<void>((resolve) => relay.listen(port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${port}`, relay };
}

/** Starts anvil and waits until this process's own fork answers with chain id 31337. */
async function startFork(forkUrl: string, block?: string): Promise<ChildProcess> {
  const args = ["--fork-url", forkUrl, "--chain-id", "31337", "--port", String(PORT), "--silent", "--retries", "10", "--fork-retry-backoff", "1000", "--steps-tracing"];
  if (block) args.push("--fork-block-number", block);
  const child = spawn("anvil", args, { stdio: ["ignore", "ignore", "pipe"] });
  const state = { exited: null as number | null, failed: "", stderr: "" };
  child.stderr?.on("data", (b) => (state.stderr += String(b)));
  child.on("error", (e) => (state.failed = `could not start anvil (install Foundry): ${e.message}`));
  child.on("exit", (code) => (state.exited = code ?? -1));
  for (let i = 0; i < 120; i++) {
    if (state.failed) throw new Error(state.failed);
    if (state.exited !== null) throw new Error(`anvil exited with code ${state.exited}: ${state.stderr.trim().slice(-400)}`);
    let chainId: string | undefined;
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      chainId = ((await r.json()) as { result?: string }).result;
    } catch {
      // not listening yet
    }
    if (chainId !== undefined) {
      if (chainId !== "0x7a69") throw new Error(`the node on port ${PORT} is not this script's fork (chain id ${chainId})`);
      return child;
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

const slotHex = (n: bigint) => pad(toHex(n), { size: 32 });

/** Sets an ERC20 balance on the fork: OpenZeppelin's `_balances` is storage slot 0 in TestToken. */
async function setTokenBalance(token: Address, who: Address, amount: bigint) {
  const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [who, 0n]));
  await test.setStorageAt({ address: token, index: slot, value: slotHex(amount) });
  const got = await fork.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [who] });
  if (got !== amount) throw new Error(`balance slot for ${token} is not slot 0`);
}

async function ready(who: Address) {
  await test.impersonateAccount({ address: who });
  await test.setBalance({ address: who, value: parseEther("100") });
  await setTokenBalance(p.ntUSD, who, 10_000_000n * USD);
  await setTokenBalance(p.ntETH, who, parseEther("10000"));
}

const agentOf = (n: Hex) => fork.readContract({ address: p.hook, abi: hookAbi, functionName: "agentOf", args: [n] });
const pendingCount = () => fork.readContract({ address: p.hook, abi: hookAbi, functionName: "pendingCount" });

/** The first storage slot of a name's Agent record. */
async function agentRecord(n: Hex): Promise<bigint> {
  const at = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [n, NODE_TO_IDX_SLOT]));
  const idx = BigInt((await fork.getStorageAt({ address: p.hook, slot: at })) ?? "0x0");
  if (idx === 0n) throw new Error(`${n} has no record in the hook`);
  return BigInt(keccak256(slotHex(AGENTS_SLOT))) + (idx - 1n) * AGENT_SLOTS;
}
const readSlot = async (slot: bigint) => BigInt((await fork.getStorageAt({ address: p.hook, slot: slotHex(slot) })) ?? "0x0");
const writeSlot = (slot: bigint, value: bigint) => test.setStorageAt({ address: p.hook, index: slotHex(slot), value: slotHex(value) });

/** As `enroll` leaves a record: no allowance and nothing pending, so their shared slot is empty. */
async function resetAllowance(n: Hex) {
  await writeSlot((await agentRecord(n)) + 3n, 0n);
  const a = await agentOf(n);
  if (a.allowance0 !== 0n || a.pending0 !== 0n) throw new Error("the allowance slot is not where the layout says");
}

/** Sets a record's score, an int32 at byte 21 of the record's second slot. */
async function setScore(n: Hex, score: number) {
  const slot = (await agentRecord(n)) + 1n;
  const mask = ((1n << 32n) - 1n) << 168n;
  await writeSlot(slot, ((await readSlot(slot)) & ~mask) | (BigInt.asUintN(32, BigInt(score)) << 168n));
  if ((await agentOf(n)).score !== score) throw new Error("the score is not where the layout says");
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

type Read = { gas: bigint; ok: boolean; tier?: string; fee?: number; graded: number; blocked: number; writes?: string };
function read(r: TransactionReceipt): Read {
  const out: Read = { gas: r.gasUsed, ok: r.status === "success", graded: 0, blocked: 0 };
  for (const log of r.logs) {
    if (log.address.toLowerCase() !== p.hook.toLowerCase()) continue;
    try {
      const e = decodeEventLog({ abi: hookAbi, data: log.data, topics: log.topics });
      if (e.eventName === "SwapPriced") {
        out.tier = TIERS[Number(e.args.tier)];
        out.fee = Number(e.args.fee);
      }
      if (e.eventName === "Graded") out.graded++;
      if (e.eventName === "AgentBlocked") out.blocked++;
    } catch {
      // another event
    }
  }
  return out;
}

/**
 * The transaction's storage writes, from the fork's opcode trace: how many SSTOREs, how many cost 20,000
 * gas or more (writes to an empty slot; changing a used slot costs about 10,000 here), and their gas.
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

/** Grades every trade already queued, so a measured swap grades only what this script queued. */
async function drainQueue(W: number) {
  for (let round = 0; round < 5; round++) {
    if ((await pendingCount()) === 0n) return;
    for (let i = 0; i <= W; i++) await receipt(await send(acct.mover, p.hook, hookAbi, "checkpoint", []));
    await receipt(await send(acct.mover, p.hook, hookAbi, "grade", [64n]));
  }
  throw new Error("the hook's queue did not drain");
}

const fmt = (n: bigint) => n.toLocaleString("en-US");
const plus = (n: bigint, base: bigint) => `+${fmt(n - base)} (+${Number(((n - base) * 1000n) / base) / 10}%)`;

async function main() {
  const source = await forkSource();
  const anvil = await startFork(source.url, arg("--block"));
  try {
    const block = await fork.getBlockNumber();
    const client = (await fork.request({ method: "web3_clientVersion" as never })) as string;
    const params = await fork.readContract({ address: p.hook, abi: hookAbi, functionName: "params" });
    const { W, K, R, FLOOR, PENALTY } = params;

    const probation = await agentOf(node.probation);
    const fresh = await agentOf(node.fresh);
    const swappers = [...Object.values(acct), probation.account, fresh.account];
    for (const who of swappers) await ready(who);
    for (const who of swappers)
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

    /** A name-tag swap that must be priced as the name and queued for grading. */
    async function queued(label: string, from: Address, usd: bigint, n: Hex, base: bigint) {
      const before = await pendingCount();
      const r = await measure(await swap(from, hooked, usd, n));
      if (!r.ok || r.tier === "ANON" || (await pendingCount()) !== before + 1n) throw new Error(`${label}: expected a name-tag swap queued for grading, got ${r.ok ? r.tier : "a revert"}`);
      rows.push({ case: label, r, base });
    }

    rows.push({ case: "No name, the block's first swap (records its open price)", r: await measure(await swap(acct.anon, hooked, 100n * USD)), base: plain100.gas });
    // A second swap in the same block: mine two transactions together.
    await test.setAutomine(false);
    const first = await swap(acct.mover, hooked, 100n * USD);
    const second = await swap(acct.anon, hooked, 100n * USD);
    await test.mine({ blocks: 1 });
    await test.setAutomine(true);
    await receipt(first);
    rows.push({ case: "No name, a later swap in the same block", r: await measure(second), base: plain100.gas });

    await queued(`Name tag ${PROBATION_NAME}, queued`, probation.account, 100n * USD, node.probation, plain100.gas);
    await queued("Name tag steady-2, inside its allowance, queued", acct.steady2, 100n * USD, node.steady2, plain100.gas);
    await queued("Name tag steady, 300 ntUSD, queued", acct.steady, 300n * USD, node.steady, plain300.gas);
    await resetAllowance(node.fresh);
    await queued(`A new name's first trade (${NEW_NAME}, its record as enroll leaves it)`, fresh.account, 100n * USD, node.fresh, plain100.gas);
    const blocked = await measure(await swap(acct.sniper, hooked, 100n * USD, node.sniper));
    if (blocked.ok) throw new Error("sniper's swap was expected to revert AgentBlocked");
    rows.push({ case: "Blocked name sniper: reverts AgentBlocked, nothing swapped", r: blocked });
    await drainQueue(W);

    // Grading in a busy pool: three trades queued in one block, a swap in each of the next W blocks (none can
    // close a window yet), then the measured swap closes all three, each over W + 1 block prices.
    await test.setAutomine(false);
    const batch = [await swap(probation.account, hooked, 100n * USD, node.probation), await swap(acct.steady2, hooked, 100n * USD, node.steady2), await swap(acct.steady, hooked, 100n * USD, node.steady)];
    await test.mine({ blocks: 1 });
    await test.setAutomine(true);
    for (const s of batch) if ((await receipt(s)).status !== "success") throw new Error("a queued trade reverted");
    if ((await pendingCount()) !== 3n) throw new Error("expected three queued trades");
    for (let i = 0; i < W; i++) if (read(await receipt(await swap(acct.mover, hooked, 100n * USD))).graded) throw new Error("a window closed early");
    const busy = await measure(await swap(acct.anon, hooked, 100n * USD));
    if (busy.graded !== 3) throw new Error(`expected three grades, got ${busy.graded}`);
    rows.push({ case: `No name, grading three trades in a busy pool (each over ${W + 1} block prices)`, r: busy, base: plain100.gas });
    await drainQueue(W);

    // A grade that blocks its agent: a score one toxic grade above the floor, a trade, a large sell after it.
    const atEdge = FLOOR + PENALTY;
    await setScore(node.fresh, atEdge);
    const before = await pendingCount();
    if (read(await receipt(await swap(fresh.account, hooked, 100n * USD, node.fresh))).tier === "ANON" || (await pendingCount()) !== before + 1n) throw new Error("the trade to be graded was not queued");
    await receipt(await swap(acct.mover, hooked, 50_000n * USD)); // moves the price far past the trade's fill
    await test.mine({ blocks: W });
    const blocking = await measure(await swap(acct.anon, hooked, 100n * USD));
    if (blocking.graded !== 1 || blocking.blocked !== 1) throw new Error(`expected one grade that blocks, got ${blocking.graded} grades and ${blocking.blocked} blocks`);
    rows.push({ case: `No name, grading one trade that blocks its agent (score ${atEdge} − ${PENALTY} = ${FLOOR})`, r: blocking, base: plain100.gas });

    console.log(`\nGas per swap on a fork of Sepolia at block ${block} (${client}), each case its own transaction. Hook params: W = ${W}, K = ${K}, R = ${R}.`);
    console.log(`Plain 0.30% v4 pool, no hook, same tokens, price and liquidity: ${fmt(plain100.gas)} for 100 ntUSD, ${fmt(plain300.gas)} for 300 ntUSD; storage writes ${plain100.writes}.\n`);
    console.log("| Swap | Tier · fee | Graded in it | Gas | Hook adds | Storage writes (SSTOREs) |");
    console.log("|---|---|---|---|---|---|");
    for (const { case: c, r, base } of rows) {
      const tier = r.ok ? `${r.tier} · ${r.fee}` : "reverted";
      console.log(`| ${c} | ${tier} | ${r.graded} | ${fmt(r.gas)} | ${base === undefined ? "n/a" : plus(r.gas, base)} | ${r.writes} |`);
    }
  } finally {
    anvil.kill();
    source.relay?.close();
  }

  // The swaps docs/PROOF.md lists, read from Sepolia itself, after the fork's table is out.
  const recorded: [string, Hex][] = [
    ["ANON, anon sells 150 ntUSD", "0xe866babd9c785010d5b36fcfb61b89aa42df86f0af50ec5b762842ab101bdf0b"],
    ["PROBATION, steady sells 200 ntUSD", "0xfeb4626799dd760ce8d224d55bf37d4930bcbbea5c9f9929a9766c456484bee4"],
    ["VERIFIED, steady sells 300 ntUSD", "0x184b3fbc729c0ce33458daabaaf347e17891648d4a568a5a17345536da48eef9"],
    ["TRUSTED, steady buys 50 ntUSD", "0x57b675a253e09522aca0476543d7f5ab7dc1288fb8df3a7fb760f3c1540e8487"],
    ["ANON, a visitor's own wallet sells 100 ntUSD", "0xd220780faa4247994fadc879b7a6db851d0dd1f93a299ca0228ee2af4b886b85"],
  ];
  console.log("\nRecorded on Sepolia (docs/PROOF.md):\n");
  console.log("| Swap | Tier · fee | Graded in it | Gas |");
  console.log("|---|---|---|---|");
  for (const [label, hash] of recorded) {
    try {
      const r = read(await sepolia.getTransactionReceipt({ hash }));
      console.log(`| ${label} | ${r.tier} · ${r.fee} | ${r.graded} | ${fmt(r.gas)} |`);
    } catch {
      console.log(`| ${label} | could not read the receipt from the public RPC | | |`);
    }
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
