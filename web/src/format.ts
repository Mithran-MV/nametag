import type { Tier } from "./api.ts";

/** Base units to a readable amount: ntUSD 6 decimals, ntETH and Sepolia ETH 18. */
export function units(base: string | bigint, decimals: number, digits = 4): string {
  const v = typeof base === "bigint" ? base : BigInt(base);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  let frac = (abs % scale).toString().padStart(decimals, "0").slice(0, digits).replace(/0+$/, "");
  if (whole === 0n && frac === "" && abs > 0n) frac = "0".repeat(digits - 1) + "1"; // never show a real amount as 0
  const w = whole.toLocaleString("en-US");
  return `${neg ? "-" : ""}${w}${frac ? `.${frac}` : ""}`;
}

export const decimalsOf = (token: "ntUSD" | "ntETH") => (token === "ntUSD" ? 6 : 18);

/** Fee in hundredths of a bip (the hook's unit) as a percentage: 10,000 is 1.00%. */
export function pct(pips: number): string {
  return `${(pips / 10_000).toFixed(2)}%`;
}

export const tierName: Record<Tier, string> = {
  ANON: "Anonymous",
  PROBATION: "Probation",
  VERIFIED: "Verified",
  TRUSTED: "Trusted",
  BLOCKED: "Blocked",
};

export function short(hex: string, n = 4): string {
  return `${hex.slice(0, 2 + n)}…${hex.slice(-n)}`;
}

export function ago(seconds?: number): string {
  if (!seconds) return "";
  const s = Math.max(0, Math.round(Date.now() / 1000 - seconds));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

/** The label before the parent: steady.nametag.eth gives "steady". */
export function label(name: string): string {
  return name.split(".")[0];
}
