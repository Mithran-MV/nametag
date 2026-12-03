import { randomUUID } from "node:crypto";
import type { Hash } from "viem";

import { redact } from "../../ens/src/env.ts";

/**
 * Jobs the page starts (a demo swap, a faucet claim) and the one queue per key that runs them. A key's
 * jobs run one at a time, so its nonce sequence has one writer. A transaction whose receipt did not come
 * back in time is "unknown", never success. The key keeps every such hash, and its next job first looks
 * each one up: it sends nothing while any is still pending, or while the lookup itself fails (AGENTS.md:
 * no blind retries).
 */
export type StepStatus = "sent" | "ok" | "reverted" | "unknown" | "skipped";
export type Step = { what: string; status: StepStatus; hash?: Hash; note?: string };
export type Job = {
  id: string;
  kind: "demo-swap" | "faucet" | "claim";
  label: string;
  status: "queued" | "running" | "done" | "failed" | "unknown"; // unknown: a transaction has no receipt yet
  created: number;
  steps: Step[];
  result?: Record<string, unknown>;
  error?: string;
};

export class Jobs {
  private all = new Map<string, Job>();
  constructor(private readonly keep = 500) {}

  create(kind: Job["kind"], label: string): Job {
    const job: Job = { id: randomUUID(), kind, label, status: "queued", created: Date.now(), steps: [] };
    this.all.set(job.id, job);
    if (this.all.size > this.keep) this.all.delete(this.all.keys().next().value as string);
    return job;
  }

  get(id: string): Job | undefined {
    return this.all.get(id);
  }
}

export class BusyError extends Error {}

/**
 * What the chain says about a hash we sent: mined (any status), still pending, or gone (the node no longer
 * knows it). A lookup that fails for any other reason throws, and the key stays held.
 */
export type TxState = "mined" | "pending" | "gone";

export class KeyQueue {
  private tail: Promise<void> = Promise.resolve();
  private waiting = 0;
  /** Hashes sent by this key whose outcome is not known yet. */
  readonly unsettled = new Set<Hash>();

  constructor(
    readonly label: string,
    private readonly lookup: (hash: Hash) => Promise<TxState>,
    private readonly maxWaiting = 5,
    /** Transactions of this key the node holds but has not mined (pending nonce minus latest). */
    private readonly inFlight: () => Promise<number> = async () => 0,
  ) {}

  get depth(): number {
    return this.waiting;
  }

  /**
   * Runs `work` after this key's earlier jobs. Throws BusyError at once if too many are waiting. `ended` is called
   * with the job's final status, also when the key held the job back and `work` never ran.
   */
  run(job: Job, work: (job: Job, sent: (step: Step) => void) => Promise<void>, ended?: (job: Job) => void): void {
    if (this.waiting >= this.maxWaiting) throw new BusyError(`${this.label} is busy: ${this.waiting} jobs are waiting; try again in a minute`);
    this.waiting++;
    this.tail = this.tail.then(async () => {
      job.status = "running";
      let started = false;
      try {
        await this.settleUnknown();
        started = true;
        await work(job, (step) => job.steps.push(step));
        job.status = "done";
      } catch (e) {
        job.status = "failed";
        job.error = redact(e instanceof Error ? e.message : e).split("\n")[0].slice(0, 300);
      } finally {
        // A step still marked sent has no receipt: its outcome is unknown, and the key waits on it.
        for (const s of job.steps) if (s.status === "sent") s.status = "unknown";
        if (started) for (const s of job.steps) if (s.hash && s.status === "unknown") this.unsettled.add(s.hash);
        if (job.steps.some((s) => s.status === "unknown")) job.status = "unknown";
        this.waiting--;
        try {
          ended?.(job);
        } catch (e) {
          console.error(`${this.label}: end of job ${job.id}: ${redact(e instanceof Error ? e.message : e).split("\n")[0]}`);
        }
      }
    });
  }

  /** Before sending again: every earlier unknown hash must be mined or gone. */
  private async settleUnknown(): Promise<void> {
    for (const hash of [...this.unsettled]) {
      let state: TxState;
      try {
        state = await this.lookup(hash);
      } catch {
        throw new Error(`could not look up an earlier transaction from ${this.label} (${hash}); nothing was sent`);
      }
      if (state === "pending") throw new Error(`an earlier transaction from ${this.label} (${hash}) is still pending; nothing was sent`);
      this.unsettled.delete(hash);
    }
    // Also covers what memory cannot: a restart, or a send whose hash never came back.
    let pending: number;
    try {
      pending = await this.inFlight();
    } catch {
      throw new Error(`could not read ${this.label}'s nonce; nothing was sent`);
    }
    if (pending > 0) throw new Error(`${this.label} has ${pending} transaction(s) waiting to be mined; nothing was sent`);
  }
}
