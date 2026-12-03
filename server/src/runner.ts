import { fileURLToPath } from "node:url";

import {
  BaseError,
  ContractFunctionRevertedError,
  encodeFunctionData,
  getAddress,
  isAddress,
  isHex,
  labelhash,
  namehash,
  parseAbi,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  verifyMessage,
  zeroAddress,
  type Address,
  type Hash,
  type Hex,
} from "viem";

import { fleetKey, publicClient, redact, walletFor } from "../../ens/src/env.ts";
import { holdKey } from "../../ens/src/lock.ts";
import { readsBack } from "../../ens/src/records.ts";
import { CLAIM_SIGNATURE_TTL_MS, claimMessage, ROLE_UPGRADE } from "../../ens/src/visitor.ts";
import { checkCaps, type Label } from "../../agents/src/caps.ts";
import { d, ethFor, hookAbi, nodeOf, pool, slot0, swap, Tier, tokenAbi, withMargin } from "../../agents/src/pool.ts";
import type { Route } from "./app.ts";
import { clientIp, HttpError, ReadLimiter, readJson, requireJson, sendJson } from "./http.ts";
import { BusyError, Jobs, KeyQueue, type Step, type TxState } from "./jobs.ts";
import { LimitError, Limits, type Rule } from "./limits.ts";
import { couldReachFloor, pickDirection, swapSteps } from "./swaps.ts";
import { claimRules, parseLabel, SUBNAME_ROLES, VISITOR_ROLES, visitorResolverInit, visitorSalt } from "./claim.ts";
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

/** Why a visitor gets no gas drip, or null if it gets one: plain accounts under 0.002 ETH, while the faucet stays above its floor. */
export function dripSkip(s: { isContract: boolean; have: bigint; faucetEth: bigint; dripsLeft: number }): string | null {
  if (s.isContract) return "gas drips go to plain accounts, not contracts";
  if (s.have >= DRIP_BELOW) return "the address already holds 0.002 Sepolia ETH or more";
  if (s.faucetEth < FAUCET_FLOOR + DRIP) return "the faucet is at its floor";
  if (s.dripsLeft === 0) return "today's gas drips are used up";
  return null;
}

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

/** Our UserRegistry under the parent name, the ENSv2 VerifiableFactory, and the parent's own registry. */
const registryAbi = parseAbi([
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
  "function getOwner(uint256 anyId) view returns (address)",
  "function getExpiry(uint256 anyId) view returns (uint64)",
  "function getResolver(string label) view returns (address)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
]);
const factoryAbi = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address)",
  "function predictProxyAddress(address deployer, uint256 salt) view returns (address)",
]);
const ROLE_REGISTRAR = 1n; // on the UserRegistry's root resource (0), granted by ens:setup (ADR-0006)
/**
 * A claim's two transactions used 2,502,019 gas (resolver) and 608,791 (register) on live Sepolia, 7.6x and 3.1x the
 * Foundry fork numbers (docs/FACTS.md); anything far above is refused. At the 2 gwei fee cap a claim costs at most
 * 0.016 Sepolia ETH, and the faucet floor stops claims before the wallet runs dry.
 */
export const CLAIM_GAS_MAX = 4_000_000n;
/** Claims share the faucet wallet's queue (5 deep); they may hold at most this many places, so the faucet keeps room. */
const CLAIM_QUEUE_MAX = 2;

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
type ClaimState = { enabled: boolean; reason?: string; parent?: string };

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
  /** Labels with a claim queued or running: a second claim for one waits for the first to end. */
  private claiming = new Set<string>();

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
      const [[tier, fee], agent, params] = await Promise.all([
        publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "quote", args: [nodeOf(name), DEMO_USD] }),
        publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "agentOf", args: [nodeOf(name)] }),
        publicClient.readContract({ address: pool.hook, abi: hookAbi, functionName: "params" }),
      ]);
      state.tier = Tier[tier];
      state.feePips = fee;
      if (Tier[tier] === "BLOCKED") return { ...state, enabled: false, reason: `${name} is blocked by the hook` };
      // Anyone can make this button's trade grade toxic by moving the price after it; the button must never be a way
      // to get the agent blocked for good, so it waits while that could happen.
      if (couldReachFloor(agent, DEMO_USD, params)) {
        const reason = couldReachFloor({ ...agent, pending0: 0n }, DEMO_USD, params)
          ? `${name}'s score is ${agent.score}, close to the block floor (${params.FLOOR}); this button no longer trades it, so nobody can get it blocked for good through the button`
          : `${name} is resting until its last trades are graded: if they all graded toxic, one more could get it blocked. Try again in a minute`;
        return { ...state, enabled: false, reason };
      }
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
    this.regrowth = new Regrowth(this.queues.get(CLONE)!, key, this.jobs, fileURLToPath(new URL("../.state/regrow.json", import.meta.url)));
    this.regrowth.start();
  }

  async actions(ip: string) {
    const [steady, anon, faucet, claim] = await Promise.all([
      this.cached("steady", () => this.demoState("steady")),
      this.cached("anon", () => this.demoState("anon")),
      this.cached("faucet", () => this.faucetState()),
      this.cached("claim", () => this.claimState()),
    ]);
    const [cAll, cIp] = claimRules(ip, zeroAddress);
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
      claim: { ...claim, leftToday: this.limits.remaining(cAll), yourLeftToday: this.limits.remaining(cIp) },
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

  /** A visitor's own address: any account except the zero address and the demo's own. */
  private visitor(input: unknown): Address {
    if (typeof input !== "string" || !isAddress(input, { strict: false })) throw new HttpError(400, "address must be an Ethereum address");
    const to = getAddress(input);
    if (to === zeroAddress) throw new HttpError(400, "not the zero address");
    if (this.own.has(to.toLowerCase())) throw new HttpError(400, "that is one of the demo's own accounts");
    return to;
  }

  /** Test tokens (each token's own once-a-day mint) and, for an empty wallet, a little Sepolia ETH. */
  async faucetClaim(input: unknown, ip: string) {
    const to = this.visitor(input);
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
      const skip = dripSkip({ isContract: !!code && code !== "0x", have, faucetEth, dripsLeft: this.limits.remaining(dripRule) });
      if (skip) {
        job.steps.push({ what: "gas drip", status: "skipped", note: skip });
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

  /** Visitor names come from the faucet wallet, which needs ROLE_REGISTRAR on our UserRegistry and its gas floor. */
  async claimState(): Promise<ClaimState> {
    const parent = d.nametag?.parent;
    const account = this.account("faucet");
    if (!account || !parent?.subregistry) return { enabled: false, reason: "names are not set up on this server" };
    const [eth, registrar] = await Promise.all([
      publicClient.getBalance({ address: account }),
      publicClient.readContract({ address: parent.subregistry, abi: registryAbi, functionName: "hasRoles", args: [0n, ROLE_REGISTRAR, account] }),
    ]);
    if (!registrar) return { enabled: false, parent: parent.name, reason: "the page's wallet cannot register names yet (npm run ens:setup grants it)" };
    if (eth < FAUCET_FLOOR) return { enabled: false, parent: parent.name, reason: "the page's wallet is below its floor (0.03 Sepolia ETH); names are paused" };
    return { enabled: true, parent: parent.name };
  }

  /** Whether a label is free under our parent name; throws 400 for a label a visitor cannot have. */
  async nameCheck(input: unknown) {
    const parent = d.nametag?.parent;
    if (!parent?.subregistry) throw new HttpError(503, "names are not set up on this server");
    const label = parseLabel(input, Object.keys(d.nametag?.agents ?? {}));
    const owner = await publicClient.readContract({ address: parent.subregistry, abi: registryAbi, functionName: "getOwner", args: [BigInt(labelhash(label))] });
    if (owner === zeroAddress) return { label, name: `${label}.${parent.name}`, available: true, owner: null, resolver: null };
    // A name already taken: its resolver lets its owner pick up a claim whose result the page missed.
    const resolver = await publicClient.readContract({ address: parent.subregistry, abi: registryAbi, functionName: "getResolver", args: [label] });
    return { label, name: `${label}.${parent.name}`, available: false, owner, resolver: resolver === zeroAddress ? null : resolver };
  }

  /**
   * A visitor name (ADR-0006), from the faucet wallet: a resolver of the visitor's own, created with its first
   * records, then the label registered to the visitor. The visitor links ERC-8004 and enrolls from its own wallet.
   */
  async claimName(body: { label?: unknown; address?: unknown; expires?: unknown; signature?: unknown } | undefined, ip: string) {
    const to = this.visitor(body?.address);
    const rules = claimRules(ip, to);
    for (const r of rules) if (this.limits.remaining(r) === 0) throw new LimitError(`limit reached: ${r.max} (${r.bucket}); try again later`);
    const expires = body?.expires;
    const at = typeof expires === "string" ? Date.parse(expires) : NaN;
    if (typeof expires !== "string" || Number.isNaN(at) || new Date(at).toISOString() !== expires) throw new HttpError(400, "expires must be an ISO 8601 time");
    // Five minutes of slack for a visitor's clock running fast.
    if (at <= Date.now() || at > Date.now() + CLAIM_SIGNATURE_TTL_MS + 5 * 60_000) throw new HttpError(400, "the signature has expired or expires too far ahead; check your clock and sign again");
    const signature = body?.signature;
    if (typeof signature !== "string" || !isHex(signature) || signature.length !== 132) throw new HttpError(400, "signature must be a 65-byte account signature");
    const check = await this.nameCheck(body?.label);
    if (this.claiming.has(check.label)) throw new HttpError(409, `a claim for ${check.name} is already running`);
    if (!check.available) throw new HttpError(409, `${check.name} is taken`);
    // The address must be the visitor's: its key signed this claim. Only a plain account (EOA): the hook names the
    // swapper by tx.origin and `enroll` must come from the account itself, so a contract wallet could not use the name,
    // and a factory of counterfactual wallets could not mint claimants.
    let signed = false;
    try {
      signed = await verifyMessage({ address: to, message: claimMessage(check.name, to, d.chainId, expires), signature });
    } catch {
      signed = false;
    }
    if (!signed) throw new HttpError(401, `the signature is not from ${to}; names are for plain accounts (EOAs)`);
    const state = await this.claimState();
    if (!state.enabled) throw new HttpError(503, state.reason ?? "unavailable");
    const queue = this.queues.get("faucet")!;
    if (queue.depth >= CLAIM_QUEUE_MAX) throw new HttpError(429, "the page's wallet is busy; try again in a minute");
    if (this.claiming.has(check.label)) throw new HttpError(409, `a claim for ${check.name} is already running`);
    const taken = this.limits.take(rules);
    this.claiming.add(check.label);
    const job = this.jobs.create("claim", "faucet");
    const wallet = walletFor(this.keys.get("faucet")!);
    const parent = d.nametag!.parent!;
    const { label, name } = check;
    this.shown.delete("claim");
    queue.run(job, async (job, sent) => {
      const s = await this.claimState();
      if (!s.enabled) throw new Error(s.reason ?? "unavailable");
      const owner = () => publicClient.readContract({ address: parent.subregistry!, abi: registryAbi, functionName: "getOwner", args: [BigInt(labelhash(label))] });
      if ((await owner()) !== zeroAddress) throw new Error(`${name} was taken in the meantime`);

      const send = async (what: string, to_: Address, data: Hex): Promise<Step> => {
        const est = await publicClient.estimateGas({ account: wallet.account, to: to_, data });
        if (est > CLAIM_GAS_MAX) throw new Error(`${what} would use ${est} gas, above the ${CLAIM_GAS_MAX} cap`);
        const gas = withMargin(est) < CLAIM_GAS_MAX ? withMargin(est) : CLAIM_GAS_MAX;
        const hash = await wallet.sendTransaction({ to: to_, data, gas });
        const step: Step = { what, status: "sent", hash };
        sent(step);
        const r = await publicClient.waitForTransactionReceipt({ hash });
        step.status = r.status === "success" ? "ok" : "reverted";
        if (r.status !== "success") throw new Error(`${what} reverted: ${hash}`);
        return step;
      };
      // A successful receipt is the result. A read-back that lags (load-balanced RPC) only adds a note.
      const lagging = "confirmed by its receipt; the node had not caught up when it was read back";

      const salt = visitorSalt(label, to);
      const resolver = await publicClient.readContract({ address: d.ens.verifiableFactory, abi: factoryAbi, functionName: "predictProxyAddress", args: [wallet.account.address, salt] });
      const code = await publicClient.getCode({ address: resolver });
      if (code && code !== "0x") {
        // A retry after the register step failed: the resolver from the first try is this visitor's, or nobody's.
        const [mine, upgrade] = await Promise.all([
          publicClient.readContract({ address: resolver, abi: registryAbi, functionName: "hasRoles", args: [0n, VISITOR_ROLES, to] }),
          publicClient.readContract({ address: resolver, abi: registryAbi, functionName: "hasRoles", args: [0n, ROLE_UPGRADE, to] }),
        ]);
        if (!mine || upgrade) throw new Error("a resolver for this name already exists and is not one this page made for this visitor");
        job.steps.push({ what: "create the visitor's resolver", status: "skipped", note: "created on an earlier try" });
      } else {
        const init = visitorResolverInit(name, to, d.nametag!.keeper!.account, { poolId: pool.poolId, hook: pool.hook, ntUSD: pool.ntUSD, chainId: d.chainId });
        const step = await send("create the visitor's resolver", d.ens.verifiableFactory, encodeFunctionData({ abi: factoryAbi, functionName: "deployProxy", args: [d.ens.permissionedResolverImpl, salt, init] }));
        const deployed = await readsBack(async () => String(((await publicClient.getCode({ address: resolver })) ?? "0x") !== "0x"), "true");
        if (!deployed) step.note = lagging;
      }

      const expiry = await publicClient.readContract({ address: d.ens.ethRegistry, abi: registryAbi, functionName: "getExpiry", args: [BigInt(labelhash(parent.label))] });
      const step = await send(`register ${name}`, parent.subregistry!, encodeFunctionData({ abi: registryAbi, functionName: "register", args: [label, to, zeroAddress, resolver, SUBNAME_ROLES, expiry] }));
      if (!(await readsBack(async () => (await owner()).toLowerCase(), to.toLowerCase()))) step.note = lagging;
      job.result = { name, label, node: namehash(name), resolver, account: to };
    }, (job) => {
      this.claiming.delete(label);
      // A claim that failed before sending anything gives its limits back, so the visitor can try again.
      if (job.status === "failed" && !job.steps.some((s) => s.hash)) this.limits.giveBack(rules, taken);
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
        if (url.pathname === "/api/name" && req.method === "GET") {
          this.readLimit.check(ip);
          return (sendJson(res, 200, await this.nameCheck(url.searchParams.get("label") ?? "")), true);
        }
        if (url.pathname === "/api/claim") {
          if (req.method !== "POST") throw new HttpError(405, "POST only");
          this.postLimit.check(ip);
          requireJson(req);
          const body = (await readJson(req, 1024)) as { label?: unknown; address?: unknown; expires?: unknown; signature?: unknown } | undefined;
          return (sendJson(res, 202, await this.claimName(body, ip)), true);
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
