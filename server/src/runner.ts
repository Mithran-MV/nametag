import {
  BaseError,
  ContractFunctionRevertedError,
  getAddress,
  isAddress,
  parseAbi,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  zeroAddress,
  type Address,
  type Hash,
  type Hex,
} from "viem";

import { fleetKey, publicClient, redact, walletFor } from "../../ens/src/env.ts";
import { holdKey } from "../../ens/src/lock.ts";
import { checkCaps, type Label } from "../../agents/src/caps.ts";
import { d, ethFor, hookAbi, nodeOf, pool, slot0, swap, Tier, tokenAbi } from "../../agents/src/pool.ts";
import type { Route } from "./app.ts";
import { clientIp, HttpError, ReadLimiter, readJson, requireJson, sendJson } from "./http.ts";
import { BusyError, Jobs, KeyQueue, type Step, type TxState } from "./jobs.ts";
import { LimitError, Limits, type Rule } from "./limits.ts";
import { pickDirection, swapSteps } from "./swaps.ts";
import { CLONE, Regrowth } from "./regrow.ts";

/**
 * The spending side of the server (ADR-0005): demo swaps for visitors with no wallet, and the faucet for
 * visitors with one. Every send goes through one queue per key. Hard limits in code: fixed sizes, per-IP,
 * per-address and global daily caps (persisted), the agents' own caps, and gas floors below which a
 * button turns off. Amounts: ntUSD 6 decimals, ntETH and Sepolia ETH 18 decimals (wei).
 */
export const DEMO_USD = 100_000_000n; // 100 ntUSD per demo swap
export const DEMO_LIMIT_BPS = 200; // a demo swap accepts at most a 2% price move
export const DEMO_GAS_FLOOR = 2_000_000_000_000_000n; // 0.002 Sepolia ETH
export const FAUCET_FLOOR = 30_000_000_000_000_000n; // 0.03 Sepolia ETH: below it the faucet stops
export const DRIP = 3_000_000_000_000_000n; // 0.003 Sepolia ETH of gas for a visitor
export const DRIP_BELOW = 2_000_000_000_000_000n; // only to a visitor holding less than 0.002
// A transfer that creates an account costs 207,391 gas on Sepolia, not 21,000 (docs/FACTS.md). The drip
// sends with the node's estimate and skips anything above this, so one drip costs at most
// 250,000 x 2 gwei = 0.0005 Sepolia ETH of gas.
export const DRIP_GAS_MAX = 250_000n;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const demoRules = (ip: string): Rule[] => [
  { bucket: "demo:all", key: "all", max: 150, windowMs: DAY },
  { bucket: "demo:ip-hour", key: ip, max: 6, windowMs: HOUR },
  { bucket: "demo:ip-day", key: ip, max: 20, windowMs: DAY },
];
export const faucetRules = (ip: string, to: Address): Rule[] => [
  { bucket: "faucet:all", key: "all", max: 60, windowMs: DAY },
  { bucket: "faucet:ip", key: ip, max: 3, windowMs: DAY },
  { bucket: "faucet:address", key: to.toLowerCase(), max: 1, windowMs: DAY },
];
export const dripRule: Rule = { bucket: "drip:all", key: "all", max: 30, windowMs: DAY };

/** The two no-wallet buttons: "swap as steady" names steady's identity; "swap anonymously" names none. */
const DEMO: Record<"steady" | "anon", { identity: boolean }> = { steady: { identity: true }, anon: { identity: false } };
type DemoLabel = keyof typeof DEMO;

const mintAbi = parseAbi(["function mint(address to)", "error TooSoon(uint256 nextAt)"]);

/**
 * A key the server may sign with: `NAMETAG_KEY_<LABEL>` from the server's env file. Only a local run
 * (`NAMETAG_LOCAL=1`) may derive one from the deployer key in .env instead.
 */
function serverKey(label: string): Hex | null {
  if (process.env[`NAMETAG_KEY_${label.toUpperCase().replace(/-/g, "_")}`]) return fleetKey(label);
  return process.env.NAMETAG_LOCAL === "1" ? fleetKey(label) : null;
}

async function inFlight(address: Address): Promise<number> {
  const [latest, pending] = await Promise.all([
    publicClient.getTransactionCount({ address, blockTag: "latest" }),
    publicClient.getTransactionCount({ address, blockTag: "pending" }),
  ]);
  return Math.max(0, pending - latest);
}

/** Only a definite "not found" from the node counts as gone; any other failure throws and holds the key. */
async function txState(hash: Hash): Promise<TxState> {
  try {
    await publicClient.getTransactionReceipt({ hash });
    return "mined";
  } catch (e) {
    if (!(e instanceof TransactionReceiptNotFoundError)) throw e;
  }
  try {
    await publicClient.getTransaction({ hash });
    return "pending";
  } catch (e) {
    if (e instanceof TransactionNotFoundError) return "gone";
    throw e;
  }
}



type DemoState = { enabled: boolean; reason?: string; account?: Address; eth?: string; tier?: string; feePips?: number; canSell?: boolean; canBuy?: boolean };
type FaucetState = { enabled: boolean; reason?: string; account?: Address; eth?: string };

export class Runner {
  readonly jobs = new Jobs();
  private keys = new Map<string, Hex>();
  private queues = new Map<string, KeyQueue>();
  private lastDir = new Map<string, boolean>();
  private own = new Set<string>();
  private shown = new Map<string, { at: number; value: Promise<unknown> }>();
  private readLimit = new ReadLimiter(60, 60_000);
  private postLimit = new ReadLimiter(10, 60_000);
  private regrowth: Regrowth | undefined;

  constructor(private readonly limits: Limits) {
    for (const label of [...Object.keys(DEMO), "faucet", CLONE]) {
      const key = serverKey(label);
      if (!key) continue;
      const address = walletFor(key).account.address;
      const expected = d.nametag?.agents?.[label]?.account ?? d.nametag?.accounts?.[label];
      if (expected && expected.toLowerCase() !== address.toLowerCase()) throw new Error(`the ${label} key does not match ${label}'s account in the deployments file`);
      holdKey(label); // one process per key on this machine
      this.keys.set(label, key);
      this.queues.set(label, new KeyQueue(label, txState, 5, () => inFlight(address)));
    }
    for (const a of Object.values(d.nametag?.agents ?? {})) this.own.add(a.account.toLowerCase());
    for (const a of Object.values(d.nametag?.accounts ?? {})) this.own.add(a.toLowerCase());
    if (d.nametag?.keeper) this.own.add(d.nametag.keeper.account.toLowerCase());
    for (const k of this.keys.values()) this.own.add(walletFor(k).account.address.toLowerCase());
  }

  private account(label: string): Address | undefined {
    const k = this.keys.get(label);
    return k ? walletFor(k).account.address : undefined;
  }

  async demoState(label: DemoLabel): Promise<DemoState> {
    const account = this.account(label);
    if (!account) return { enabled: false, reason: "this demo wallet is not set up on this server" };
    const { sqrtPriceX96 } = await slot0();
    const [eth, usd, ntEth] = await Promise.all([
      publicClient.getBalance({ address: account }),
      publicClient.readContract({ address: pool.ntUSD, abi: tokenAbi, functionName: "balanceOf", args: [account] }),
      publicClient.readContract({ address: pool.ntETH, abi: tokenAbi, functionName: "balanceOf", args: [account] }),
    ]);
    const canSell = usd >= DEMO_USD;
    const canBuy = ntEth >= ethFor(DEMO_USD, sqrtPriceX96);
    const state: DemoState = { enabled: true, account, eth: eth.toString(), canSell, canBuy };
    if (DEMO[label].identity) {
      const name = d.nametag!.agents![label]!.name;
      const [tier, fee] = await publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "quote", args: [nodeOf(name), DEMO_USD] });
      state.tier = Tier[tier];
      state.feePips = fee;
      if (Tier[tier] === "BLOCKED") return { ...state, enabled: false, reason: `${name} is blocked by the hook` };
    }
    if (eth < DEMO_GAS_FLOOR) return { ...state, enabled: false, reason: "the demo wallet is below its gas floor (0.002 Sepolia ETH); the feed still shows past swaps" };
    if (!canSell && !canBuy) return { ...state, enabled: false, reason: "the demo wallet is out of test tokens" };
    try {
      checkCaps(label as Label, DEMO_USD);
    } catch (e) {
      return { ...state, enabled: false, reason: (e as Error).message };
    }
    return state;
  }

  async faucetState(): Promise<FaucetState> {
    const account = this.account("faucet");
    if (!account) return { enabled: false, reason: "the faucet is not set up on this server" };
    const eth = await publicClient.getBalance({ address: account });
    if (eth < FAUCET_FLOOR) return { enabled: false, account, eth: eth.toString(), reason: "the faucet is below its floor (0.03 Sepolia ETH) and has stopped; demo swaps still work" };
    return { enabled: true, account, eth: eth.toString() };
  }

  /** The page's view of a state, cached for 10 seconds; a job always reads afresh. */
  private cached<T>(k: string, load: () => Promise<T>): Promise<T> {
    const hit = this.shown.get(k);
    if (hit && Date.now() - hit.at < 10_000) return hit.value as Promise<T>;
    const value = load();
    this.shown.set(k, { at: Date.now(), value });
    value.catch(() => this.shown.delete(k));
    return value;
  }

  /** Starts the regrowth loop if this server holds the clone's key. */
  startRegrowth(): void {
    const key = this.keys.get(CLONE);
    if (!key) return;
    this.regrowth = new Regrowth(this.queues.get(CLONE)!, key, this.jobs);
    this.regrowth.start();
  }

  async actions(ip: string) {
    const [steady, anon, faucet] = await Promise.all([
      this.cached("steady", () => this.demoState("steady")),
      this.cached("anon", () => this.demoState("anon")),
      this.cached("faucet", () => this.faucetState()),
    ]);
    const [all, hour, day] = demoRules(ip);
    const [fAll, fIp] = faucetRules(ip, zeroAddress);
    return {
      demo: {
        size: { amount: DEMO_USD.toString(), decimals: 6, token: "ntUSD" },
        steady,
        anon,
        leftToday: this.limits.remaining(all),
        yourLeftThisHour: this.limits.remaining(hour),
        yourLeftToday: this.limits.remaining(day),
      },
      regrowth: this.regrowth?.status ?? { name: null, state: "not run on this server", updated: Date.now() },
      faucet: { ...faucet, leftToday: this.limits.remaining(fAll), yourLeftToday: this.limits.remaining(fIp), dripsLeftToday: this.limits.remaining(dripRule), drip: DRIP.toString(), dripBelow: DRIP_BELOW.toString() },
    };
  }

  /** Starts one demo swap. Checks run first; the limits are counted only once it is queued. */
  async demoSwap(label: string, ip: string) {
    if (!Object.hasOwn(DEMO, label)) throw new HttpError(400, `as must be one of ${Object.keys(DEMO).join(", ")}`);
    const l = label as DemoLabel;
    // A visitor already at a limit is refused before any chain read.
    for (const r of demoRules(ip)) if (this.limits.remaining(r) === 0) throw new LimitError(`limit reached: ${r.max} (${r.bucket}); try again later`);
    const state = await this.demoState(l);
    if (!state.enabled) throw new HttpError(503, state.reason ?? "unavailable");
    const queue = this.queues.get(l)!;
    if (queue.depth >= 5) throw new HttpError(429, `${l} is busy; try again in a minute`);
    this.limits.take(demoRules(ip));
    const job = this.jobs.create("demo-swap", l);
    const key = this.keys.get(l)!;
    this.shown.delete(l);
    queue.run(job, async (job, sent) => {
      const s = await this.demoState(l);
      if (!s.enabled) throw new Error(s.reason ?? "unavailable");
      const zeroForOne = pickDirection(this.lastDir.get(l), !!s.canSell, !!s.canBuy);
      if (zeroForOne === null) throw new Error("the demo wallet is out of test tokens");
      const r = await swap({
        label: l as Label,
        key,
        zeroForOne,
        usd: DEMO_USD,
        identity: DEMO[l].identity ? nodeOf(d.nametag!.agents![l]!.name) : undefined,
        limitBps: DEMO_LIMIT_BPS,
        onTx: swapSteps(sent),
      });
      this.lastDir.set(l, zeroForOne);
      job.result = { ...r, as: l, name: DEMO[l].identity ? d.nametag!.agents![l]!.name : null };
      if (!r.ok) throw new Error(`the swap reverted: ${r.revert ?? "no reason"}`);
    });
    return job;
  }

  /** Test tokens (each token's own once-a-day mint) and, for an empty wallet, a little Sepolia ETH. */
  async faucetClaim(input: unknown, ip: string) {
    if (typeof input !== "string" || !isAddress(input, { strict: false })) throw new HttpError(400, "address must be an Ethereum address");
    const to = getAddress(input);
    if (to === zeroAddress) throw new HttpError(400, "not the zero address");
    if (this.own.has(to.toLowerCase())) throw new HttpError(400, "that is one of the demo's own accounts");
    for (const r of faucetRules(ip, to)) if (this.limits.remaining(r) === 0) throw new LimitError(`limit reached: ${r.max} per day (${r.bucket}); try again tomorrow`);
    const state = await this.faucetState();
    if (!state.enabled) throw new HttpError(503, state.reason ?? "unavailable");
    const queue = this.queues.get("faucet")!;
    if (queue.depth >= 5) throw new HttpError(429, "the faucet is busy; try again in a minute");
    this.limits.take(faucetRules(ip, to));
    const job = this.jobs.create("faucet", "faucet");
    const wallet = walletFor(this.keys.get("faucet")!);
    this.shown.delete("faucet");
    queue.run(job, async (_job, sent) => {
      for (const [token, symbol] of [[pool.ntUSD, "ntUSD"], [pool.ntETH, "ntETH"]] as const) {
        let request;
        try {
          ({ request } = await publicClient.simulateContract({ account: wallet.account, address: token, abi: mintAbi, functionName: "mint", args: [to] }));
        } catch (e) {
          const revert = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
          if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName === "TooSoon") {
            const nextAt = Number(revert.data.args?.[0] ?? 0);
            job.steps.push({ what: `mint ${symbol}`, status: "skipped", note: `this address already claimed ${symbol} today; next at ${new Date(nextAt * 1000).toISOString()}` });
            continue;
          }
          throw new Error(`mint ${symbol} would fail: ${redact(e).split("\n")[0].slice(0, 160)}`);
        }
        const hash = await wallet.writeContract(request);
        const step: Step = { what: `mint ${symbol}`, status: "sent", hash };
        sent(step);
        const r = await publicClient.waitForTransactionReceipt({ hash });
        step.status = r.status === "success" ? "ok" : "reverted";
        if (r.status !== "success") throw new Error(`mint ${symbol} reverted: ${hash}`);
      }
      const [have, faucetEth, code] = await Promise.all([
        publicClient.getBalance({ address: to }),
        publicClient.getBalance({ address: wallet.account.address }),
        publicClient.getCode({ address: to }),
      ]);
      if (code && code !== "0x") {
        job.steps.push({ what: "gas drip", status: "skipped", note: "gas drips go to plain accounts, not contracts" });
      } else if (have >= DRIP_BELOW) {
        job.steps.push({ what: "gas drip", status: "skipped", note: "the address already holds 0.002 Sepolia ETH or more" });
      } else if (faucetEth < FAUCET_FLOOR + DRIP) {
        job.steps.push({ what: "gas drip", status: "skipped", note: "the faucet is at its floor" });
      } else if (this.limits.remaining(dripRule) === 0) {
        job.steps.push({ what: "gas drip", status: "skipped", note: "today's gas drips are used up" });
      } else {
        const gas = await publicClient.estimateGas({ account: wallet.account, to, value: DRIP });
        if (gas > DRIP_GAS_MAX) {
          job.steps.push({ what: "gas drip", status: "skipped", note: `a transfer to this address would use ${gas} gas` });
        } else {
          this.limits.take([dripRule]);
          const hash = await wallet.sendTransaction({ to, value: DRIP, gas });
          const step: Step = { what: "gas drip 0.003 Sepolia ETH", status: "sent", hash };
          sent(step);
          const r = await publicClient.waitForTransactionReceipt({ hash });
          step.status = r.status === "success" ? "ok" : "reverted";
          if (r.status !== "success") throw new Error(`the gas drip reverted: ${hash}`);
        }
      }
      job.result = { to };
    });
    return job;
  }

  routes(): Route {
    return async (req, res, url) => {
      const ip = clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]);
      try {
        if (url.pathname === "/api/actions" && req.method === "GET") {
          this.readLimit.check(ip);
          return (sendJson(res, 200, await this.actions(ip)), true);
        }
        if (url.pathname.startsWith("/api/jobs/") && req.method === "GET") {
          this.readLimit.check(ip);
          const job = this.jobs.get(url.pathname.slice("/api/jobs/".length));
          if (!job) throw new HttpError(404, "no such job");
          return (sendJson(res, 200, job), true);
        }
        if (url.pathname === "/api/demo-swap") {
          if (req.method !== "POST") throw new HttpError(405, "POST only");
          this.postLimit.check(ip);
          requireJson(req);
          const body = (await readJson(req, 1024)) as { as?: unknown } | undefined;
          return (sendJson(res, 202, await this.demoSwap(String(body?.as ?? ""), ip)), true);
        }
        if (url.pathname === "/api/faucet") {
          if (req.method !== "POST") throw new HttpError(405, "POST only");
          this.postLimit.check(ip);
          requireJson(req);
          const body = (await readJson(req, 1024)) as { address?: unknown } | undefined;
          return (sendJson(res, 202, await this.faucetClaim(body?.address, ip)), true);
        }
        return false;
      } catch (e) {
        if (e instanceof LimitError || e instanceof BusyError) return (sendJson(res, 429, { error: e.message }), true);
        throw e;
      }
    };
  }
}
