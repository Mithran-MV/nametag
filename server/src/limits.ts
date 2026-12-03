import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Sliding-window limits for the public endpoints that spend: demo swaps and the faucet (ADR-0005). A
 * request names every rule it falls under (global, per IP, per address); it is admitted only if all of
 * them have room, and then counts against all of them, so a refused request uses nothing. Counts are
 * kept in a local file, written atomically, so a restart does not reset a day. This process is the only
 * writer (one process per server, lock in ens/src/lock.ts).
 */
export type Rule = { bucket: string; key: string; max: number; windowMs: number };

export class LimitError extends Error {}

const HOUR = 3_600_000;

function per(windowMs: number): string {
  if (windowMs === HOUR) return "hour";
  if (windowMs === 24 * HOUR) return "day";
  return `${Math.round(windowMs / 60_000)} minutes`;
}

export class Limits {
  private hits: Record<string, number[]>;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.hits = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, number[]>) : {};
  }

  private recent(r: Rule): number[] {
    const since = this.now() - r.windowMs;
    return (this.hits[`${r.bucket}|${r.key}`] ?? []).filter((t) => t > since);
  }

  remaining(r: Rule): number {
    return Math.max(0, r.max - this.recent(r).length);
  }

  /** Admits the request under every rule, or throws LimitError naming the first rule that is full. */
  take(rules: Rule[]): void {
    for (const r of rules) {
      if (this.recent(r).length >= r.max) throw new LimitError(`limit reached: ${r.max} per ${per(r.windowMs)} (${r.bucket})`);
    }
    const t = this.now();
    for (const r of rules) this.hits[`${r.bucket}|${r.key}`] = [...this.recent(r), t];
    this.save();
  }

  private save() {
    const longest = 7 * 24 * HOUR;
    for (const [k, v] of Object.entries(this.hits)) {
      const kept = v.filter((t) => t > this.now() - longest);
      if (kept.length) this.hits[k] = kept;
      else delete this.hits[k];
    }
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.hits));
    renameSync(tmp, this.file);
  }
}
