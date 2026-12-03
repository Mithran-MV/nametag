import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { parseAbi, type Address, type Hex } from "viem";

import { dnsEncode } from "../../ens/src/dns.ts";
import { publicClient, redact, walletFor } from "../../ens/src/env.ts";
import { checkCaps } from "../../agents/src/caps.ts";
import { d, ethFor, hookAbi, nodeOf, pool, slot0, swap, tokenAbi, withMargin } from "../../agents/src/pool.ts";
import type { Job, Jobs, KeyQueue, Step } from "./jobs.ts";
import { couldReachFloor, pickDirection, swapSteps } from "./swaps.ts";

/**
 * The fleet regrows (SPEC section 3, agents/; ADR-0005). When a fleet agent is blocked and the clone is not
 * live, the runner enrolls the clone (`steady-2`, provisioned ahead with `npm run ens:setup steady-2`) from
 * the clone's own account. The clone copies `steady`, the best-graded fleet agent (the only other identity agent
 * with a graded record), so it is enrolled only while `steady` itself is not blocked: the fleet never re-spawns a
 * blocked strategy. The hook starts it at PROBATION like any new agent: it inherits no score. It then trades
 * steady's small two-sided strategy, slowly, under its own caps (agents/src/caps.ts), and pauses while one more
 * trade could get it blocked (swaps.ts `couldReachFloor`). Amounts: ntUSD 6 decimals, Sepolia ETH 18 decimals (wei).
 */
export const CLONE = "steady-2";
export const SOURCE = "steady"; // whose strategy the clone trades
export const CLONE_USD = 50_000_000n; // 50 ntUSD a trade
export const CLONE_LIMIT_BPS = 200;
export const CLONE_GAS_FLOOR = 2_000_000_000_000_000n; // 0.002 Sepolia ETH
const TRADE_EVERY_MS = 30 * 60_000;
const TICK_MS = 2 * 60_000;

const mintAbi = parseAbi(["function mint(address to)"]);

/** What the clone should do next, from chain state. Pure, so the rule is tested on its own. */
export function nextMove(s: {
  otherBlocked: boolean; // a fleet agent other than the clone's source is blocked
  sourceBlocked: boolean; // the source itself is blocked: its strategy is not re-spawned
  enrolled: boolean;
  blocked: boolean;
  sinceTradeMs: number;
  gasOk: boolean;
  nearFloor: boolean; // one more trade could get the clone blocked
}): "enroll" | "trade" | "wait" {
  if (s.blocked || !s.gasOk) return "wait";
  if (!s.enrolled) return s.otherBlocked && !s.sourceBlocked ? "enroll" : "wait";
  return s.sinceTradeMs >= TRADE_EVERY_MS && !s.nearFloor ? "trade" : "wait";
}

export type CloneStatus = { name: string | null; state: string; enrolledTx?: Hex; lastTx?: Hex; lastTier?: string; updated: number };

export class Regrowth {
  status: CloneStatus = { name: null, state: "not started", updated: Date.now() };
  private lastTrade = 0;
  private lastDir: boolean | undefined;
  private ticking = false;
  private lastJob: Job | undefined;

  constructor(
    private readonly queue: KeyQueue,
    private readonly key: Hex,
    private readonly jobs: Jobs,
    /** Where the last trade's time is kept, so a restart does not make the clone trade early. */
    private readonly stateFile?: string,
  ) {
    if (stateFile && existsSync(stateFile)) this.lastTrade = Number((JSON.parse(readFileSync(stateFile, "utf8")) as { lastTrade?: number }).lastTrade ?? 0);
  }

  start(): void {
    const run = async () => {
      if (this.ticking) return; // a slow check never overlaps the next one
      this.ticking = true;
      try {
        await this.tick();
      } catch (e) {
        this.status = { ...this.status, state: `check failed: ${redact(e).split("\n")[0].slice(0, 160)}`, updated: Date.now() };
      } finally {
        this.ticking = false;
      }
    };
    setTimeout(() => void run(), 15_000).unref();
    setInterval(() => void run(), TICK_MS).unref();
  }

  async tick(): Promise<void> {
    const agents = d.nametag?.agents ?? {};
    const clone = agents[CLONE];
    if (!clone) return void (this.status = { name: null, state: `${CLONE} is not provisioned (npm run ens:setup ${CLONE})`, updated: Date.now() });
    const account = walletFor(this.key).account.address;
    if (account !== clone.account) throw new Error(`the ${CLONE} key does not match its account`);
    if (this.queue.depth > 0) return; // one job at a time for this key
    const fleet = Object.entries(agents).filter(([label]) => label !== CLONE);
    const [infos, mine, eth, params] = await Promise.all([
      Promise.all(fleet.map(([, a]) => publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [nodeOf(a.name)] }))),
      publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [nodeOf(clone.name)] }),
      publicClient.getBalance({ address: account }),
      publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "params" }),
    ]);
    const nearFloor = couldReachFloor(mine, CLONE_USD, params);
    const move = nextMove({
      otherBlocked: infos.some((info, i) => info.blocked && fleet[i][0] !== SOURCE),
      sourceBlocked: infos.some((info, i) => info.blocked && fleet[i][0] === SOURCE),
      enrolled: mine.enrolled,
      blocked: mine.blocked,
      sinceTradeMs: Date.now() - this.lastTrade,
      gasOk: eth >= CLONE_GAS_FLOOR,
      nearFloor,
    });
    const failed = this.lastJob && (this.lastJob.status === "failed" || this.lastJob.status === "unknown") ? `; last attempt ${this.lastJob.status}: ${this.lastJob.error ?? "no receipt yet"}` : "";
    const base = { ...this.status, name: clone.name, updated: Date.now() };
    if (move === "wait") {
      const state = mine.blocked
        ? "blocked"
        : eth < CLONE_GAS_FLOOR
          ? "below its gas floor"
          : mine.enrolled
            ? nearFloor
              ? "paused: if its trades waiting to be graded all graded toxic, one more could block it"
              : `trading every ${TRADE_EVERY_MS / 60_000} minutes`
            : infos.some((info, i) => info.blocked && fleet[i][0] === SOURCE)
              ? `waiting: ${SOURCE}, whose strategy it copies, is blocked`
              : "waiting: no fleet agent is blocked";
      this.status = { ...base, state: state + failed };
      return;
    }
    const job = this.jobs.create("demo-swap", CLONE);
    this.lastJob = job;
    if (move === "enroll") {
      this.status = { ...base, state: `enrolling${failed}` };
      this.queue.run(job, async (_job, sent) => {
        const wallet = walletFor(this.key);
        const args = [dnsEncode(clone.name), account, BigInt(clone.agentId)] as const;
        const gas = withMargin(await publicClient.estimateContractGas({ account: wallet.account, address: pool.hook, abi: hookAbi, functionName: "enroll", args }));
        const hash = await wallet.writeContract({ address: pool.hook, abi: hookAbi, functionName: "enroll", args, gas });
        const step: Step = { what: `enroll ${clone.name}`, status: "sent", hash };
        sent(step);
        const r = await publicClient.waitForTransactionReceipt({ hash });
        step.status = r.status === "success" ? "ok" : "reverted";
        if (r.status !== "success") throw new Error(`enroll reverted: ${hash}`);
        this.status = { ...this.status, state: "enrolled at PROBATION", enrolledTx: hash, updated: Date.now() };
      });
      return;
    }
    this.status = { ...base, state: "trading" };
    this.lastTrade = Date.now(); // counted at the attempt, so a failing trade does not retry every tick
    if (this.stateFile) {
      mkdirSync(dirname(this.stateFile), { recursive: true });
      writeFileSync(this.stateFile, `${JSON.stringify({ lastTrade: this.lastTrade })}\n`);
    }
    this.queue.run(job, async (_job, sent) => {
      checkCaps(CLONE, CLONE_USD);
      const wallet = walletFor(this.key);
      const { sqrtPriceX96 } = await slot0();
      const balance = (token: Address) => publicClient.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [account] });
      let [usd, ntEth] = await Promise.all([balance(pool.ntUSD), balance(pool.ntETH)]);
      if (usd < CLONE_USD && ntEth < ethFor(CLONE_USD, sqrtPriceX96)) {
        // Out of test tokens: each token's own faucet, once a day per address.
        for (const [token, symbol] of [[pool.ntUSD, "ntUSD"], [pool.ntETH, "ntETH"]] as const) {
          const { request } = await publicClient.simulateContract({ account: wallet.account, address: token, abi: mintAbi, functionName: "mint", args: [account] });
          const hash = await wallet.writeContract(request);
          const step: Step = { what: `mint ${symbol}`, status: "sent", hash };
          sent(step);
          const r = await publicClient.waitForTransactionReceipt({ hash });
          step.status = r.status === "success" ? "ok" : "reverted";
          if (r.status !== "success") throw new Error(`mint ${symbol} reverted: ${hash}`);
        }
        [usd, ntEth] = await Promise.all([balance(pool.ntUSD), balance(pool.ntETH)]);
      }
      const zeroForOne = pickDirection(this.lastDir, usd >= CLONE_USD, ntEth >= ethFor(CLONE_USD, sqrtPriceX96));
      if (zeroForOne === null) throw new Error(`${CLONE} is out of test tokens`);
      const r = await swap({ label: CLONE, key: this.key, zeroForOne, usd: CLONE_USD, identity: nodeOf(clone.name), limitBps: CLONE_LIMIT_BPS, onTx: swapSteps(sent) });
      this.lastDir = zeroForOne;
      this.status = { ...this.status, lastTx: r.hash, lastTier: r.tier, updated: Date.now() };
      if (!r.ok) throw new Error(`the swap reverted: ${r.revert ?? "no reason"}`);
    });
  }
}
