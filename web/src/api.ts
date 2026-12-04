import type { Address, Hex } from "viem";

/** The server's JSON API (server/src/app.ts, runner.ts). Amounts are strings of base units. */

export type Tier = "ANON" | "PROBATION" | "VERIFIED" | "TRUSTED" | "BLOCKED";

export type Status = {
  chainId: number;
  explorer: string;
  head: string;
  indexedAt: number | null;
  indexError: string | null;
  contracts: { hook: Address; poolId: Hex; ntUSD: Address; ntETH: Address; poolManager: Address; poolSwapTest: Address; identityRegistry: Address };
  poolKey: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
  parent: string;
  fleet: { label: string; name: string; account: Address; agentId: string }[];
  pool: {
    sqrtPriceX96: string;
    tick: number;
    usdPerEth: number;
    liquidity: string;
    seededPosition: { tokenId: string; liquidity: string; feesNtUSD: string; feesNtETH: string };
  };
  params: {
    feeAnon: number;
    feeBase: number;
    feeTrusted: number;
    gradedForTrust: number;
    goodScore: number;
    blockAtScore: number;
    reward: number;
    penalty: number;
    scoreMax: number;
    windowBlocks: number;
    thetaBps: number;
    minAmount0: string;
  };
  faucetAmount: { ntUSD: string; ntETH: string };
};

type Base = { block: string; tx: Hex; logIndex: number; name: string | null; time?: number };
export type FeedRow =
  | (Base & { kind: "swap"; node: Hex | null; tier: Tier; feePips: number; tokenIn: "ntUSD" | "ntETH"; amountIn: string; amountOut: string; lpFee: string; sender?: Address; senderLabel?: string })
  | (Base & { kind: "graded"; node: Hex; toxic: boolean; score: number; graded: number; allowance: string })
  | (Base & { kind: "blocked"; node: Hex })
  | (Base & { kind: "enrolled"; node: Hex; account: Address; agentId: string })
  | (Base & { kind: "unenrolled"; node: Hex });
/** `rows` is newest first: every event among the newest `recent`, then only the older ones a page still needs. */
export type Feed = { ready: boolean; head: string; counts: { swaps: number; blocked: number; graded: number }; recent: number; rows: FeedRow[] };

export type DemoState = { enabled: boolean; reason?: string; account?: Address; eth?: string; tier?: Tier; feePips?: number };
export type Actions = {
  demo: { size: { amount: string; decimals: number; token: string }; steady: DemoState; anon: DemoState; leftToday: number; yourLeftThisHour: number; yourLeftToday: number };
  regrowth: { name: string | null; state: string; enrolledTx?: Hex; lastTx?: Hex; lastTier?: string; updated: number };
  faucet: { enabled: boolean; reason?: string; account?: Address; eth?: string; leftToday: number; yourLeftToday: number; dripsLeftToday: number; drip: string; dripBelow: string };
  claim?: { enabled: boolean; reason?: string; parent?: string; leftToday: number; yourLeftToday: number };
};

export type NameCheck = { label: string; name: string; available: boolean; owner: Address | null; resolver: Address | null };

export type Step = { what: string; status: "sent" | "ok" | "reverted" | "unknown" | "skipped"; hash?: Hex; note?: string };
export type Job = {
  id: string;
  kind: "demo-swap" | "faucet" | "claim";
  label: string;
  status: "queued" | "running" | "done" | "failed" | "unknown";
  steps: Step[];
  error?: string;
  result?: { hash?: Hex; block?: string; ok?: boolean; tier?: Tier; fee?: number; amount0?: string; amount1?: string; tokenIn?: "ntUSD" | "ntETH"; amountIn?: string; lpFee?: string; name?: string | null; as?: string; to?: Address; label?: string; node?: Hex; resolver?: Address; account?: Address };
};

export type Agent = {
  name: string;
  node: Hex;
  underParent: boolean;
  records: { addr: Address | null; "nametag.score": string; "agent-context": string; "agent-endpoint[mcp]": string; "payment-preference": string };
  erc8004Link: { key: string; value: string } | null;
  hook: { enrolled: boolean; blocked: boolean; account: Address; agentId: string; score: number; graded: number; allowance0: string; pending0: string };
  quote: { amount0: string; tier: Tier; feePips: number };
};

export type Refusal = { name: string; refused: boolean; reason: string; recordedTx: Hex | null };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { accept: "application/json", ...(init?.body ? { "content-type": "application/json" } : {}) } });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? `the server answered ${res.status}`);
  return body as T;
}

export const api = {
  status: () => call<Status>("/api/status"),
  feed: (limit = 60) => call<Feed>(`/api/feed?limit=${limit}`),
  actions: () => call<Actions>("/api/actions"),
  agent: (name: string, amount0?: string) => call<Agent>(`/api/agent?name=${encodeURIComponent(name)}${amount0 ? `&amount0=${amount0}` : ""}`),
  refusal: () => call<Refusal>("/api/refusal"),
  job: (id: string) => call<Job>(`/api/jobs/${encodeURIComponent(id)}`),
  demoSwap: (as: "steady" | "anon") => call<Job>("/api/demo-swap", { method: "POST", body: JSON.stringify({ as }) }),
  faucet: (address: Address) => call<Job>("/api/faucet", { method: "POST", body: JSON.stringify({ address }) }),
  name: (label: string) => call<NameCheck>(`/api/name?label=${encodeURIComponent(label)}`),
  claim: (label: string, address: Address, expires: string, signature: Hex) => call<Job>("/api/claim", { method: "POST", body: JSON.stringify({ label, address, expires, signature }) }),
};

/** Polls a job until it ends: done, failed, or unknown (a transaction with no receipt yet, which the server keeps watching). */
export async function follow(id: string, onUpdate: (job: Job) => void): Promise<Job> {
  for (;;) {
    const job = await api.job(id);
    onUpdate(job);
    if (job.status === "done" || job.status === "failed" || job.status === "unknown") return job;
    await new Promise((r) => setTimeout(r, 2500));
  }
}
