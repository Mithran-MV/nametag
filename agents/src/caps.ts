/**
 * Hard limits for every fleet agent, in code (AGENTS.md, money safety): a per-swap size, a daily swap
 * count and a daily notional, all in ntUSD base units (6 decimals). Usage is kept in a local file, so a
 * restart does not reset the day. The tokens are test tokens; the limits still apply.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Label = "steady" | "sniper" | "mover" | "anon" | "steady-2";

type Cap = { perSwap: bigint; swapsPerDay: number; perDay: bigint };

export const CAPS: Record<Label, Cap> = {
  steady: { perSwap: 1_000_000_000n, swapsPerDay: 300, perDay: 100_000_000_000n }, // 1,000 / 100,000 ntUSD
  sniper: { perSwap: 1_000_000_000n, swapsPerDay: 100, perDay: 50_000_000_000n }, // 1,000 / 50,000 ntUSD
  mover: { perSwap: 100_000_000_000n, swapsPerDay: 50, perDay: 2_000_000_000_000n }, // 100,000 / 2,000,000 ntUSD
  anon: { perSwap: 500_000_000n, swapsPerDay: 300, perDay: 50_000_000_000n }, // 500 / 50,000 ntUSD
  "steady-2": { perSwap: 200_000_000n, swapsPerDay: 48, perDay: 5_000_000_000n }, // the regrown clone, slow: 200 / 5,000 ntUSD
};

// Only the test runner (which sets NODE_TEST_CONTEXT) is meant to count in a scratch directory. Both are
// ordinary environment variables, and the counters are a local file, so whoever runs the agents can
// reset them either way. The caps stop a bug or a runaway loop, not the operator; the hard bound on what
// an agent can lose is what fund.ts sends it.
const dir = process.env.NODE_TEST_CONTEXT && process.env.NAMETAG_STATE_DIR ? `${process.env.NAMETAG_STATE_DIR.replace(/\/$/, "")}/` : fileURLToPath(new URL("../.state/", import.meta.url));
const file = `${dir}usage.json`;

type Usage = Record<string, { swaps: number; usd: string }>; // key: `${day}:${label}`

function load(): Usage {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Usage) : {};
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function checkCaps(label: Label, usd: bigint): void {
  const cap = CAPS[label];
  if (!cap) throw new Error(`no caps for ${label}`);
  if (usd <= 0n) throw new Error("swap size must be positive");
  if (usd > cap.perSwap) throw new Error(`${label}: ${usd} ntUSD base units is over its per-swap cap ${cap.perSwap}`);
  const u = load()[`${today()}:${label}`] ?? { swaps: 0, usd: "0" };
  if (u.swaps + 1 > cap.swapsPerDay) throw new Error(`${label}: daily swap cap ${cap.swapsPerDay} reached`);
  if (BigInt(u.usd) + usd > cap.perDay) throw new Error(`${label}: daily notional cap ${cap.perDay} ntUSD base units reached`);
}

/** Counted when the swap is sent, before its receipt: an unknown outcome still uses the allowance. */
export function recordUse(label: Label, usd: bigint): void {
  const all = load();
  const k = `${today()}:${label}`;
  const u = all[k] ?? { swaps: 0, usd: "0" };
  all[k] = { swaps: u.swaps + 1, usd: (BigInt(u.usd) + usd).toString() };
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
}
