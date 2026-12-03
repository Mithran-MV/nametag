import assert from "node:assert/strict";
import { test } from "node:test";
import type { Hash } from "viem";

import { BusyError, Jobs, KeyQueue, type TxState } from "../src/jobs.ts";

const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hash;
const settle = () => new Promise((r) => setTimeout(r, 5));

async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) await settle();
  assert.ok(cond(), "timed out");
}

test("a key's jobs run one at a time, in order", async () => {
  const jobs = new Jobs();
  const q = new KeyQueue("steady", async () => "mined");
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const a = jobs.create("demo-swap", "steady");
  const b = jobs.create("demo-swap", "steady");
  q.run(a, async () => {
    order.push("a starts");
    await gate;
    order.push("a ends");
  });
  q.run(b, async () => void order.push("b runs"));
  await settle();
  assert.deepEqual(order, ["a starts"], "b waits for a");
  release();
  await until(() => b.status === "done");
  assert.deepEqual(order, ["a starts", "a ends", "b runs"]);
});

test("a send with no receipt is unknown, not success, and the next job waits while it is pending", async () => {
  const jobs = new Jobs();
  let chain: TxState = "pending";
  const q = new KeyQueue("anon", async () => chain);
  const first = jobs.create("demo-swap", "anon");
  q.run(first, async (_job, sent) => {
    sent({ what: "swap", status: "sent", hash: h(1) });
    throw new Error("timed out waiting for the receipt");
  });
  await until(() => first.status === "unknown");
  assert.equal(first.steps[0].status, "unknown");
  assert.deepEqual([...q.unsettled], [h(1)]);

  let ran = false;
  const second = jobs.create("demo-swap", "anon");
  q.run(second, async () => void (ran = true));
  await until(() => second.status === "failed");
  assert.equal(ran, false, "nothing was sent while the earlier transaction was pending");
  assert.match(second.error ?? "", /still pending/);
  assert.deepEqual([...q.unsettled], [h(1)], "a refused job does not forget the pending hash");

  chain = "mined";
  const third = jobs.create("demo-swap", "anon");
  q.run(third, async () => void (ran = true));
  await until(() => third.status === "done");
  assert.equal(ran, true);
  assert.equal(q.unsettled.size, 0);
});

test("a dropped transaction frees the key", async () => {
  const jobs = new Jobs();
  const q = new KeyQueue("faucet", async () => "gone");
  q.unsettled.add(h(2));
  const job = jobs.create("faucet", "faucet");
  q.run(job, async () => {});
  await until(() => job.status === "done");
  assert.equal(q.unsettled.size, 0);
});

test("every unknown hash is watched: a mined approve does not free the key while its swap is pending", async () => {
  const jobs = new Jobs();
  const state: Record<string, TxState> = { [h(3)]: "mined", [h(4)]: "pending" };
  const q = new KeyQueue("steady", async (hash) => state[hash]);
  const first = jobs.create("demo-swap", "steady");
  q.run(first, async (_job, sent) => {
    sent({ what: "approve", status: "sent", hash: h(3) });
    sent({ what: "swap", status: "sent", hash: h(4) });
    throw new Error("timed out waiting for the receipt");
  });
  await until(() => first.status === "unknown");
  let ran = false;
  const second = jobs.create("demo-swap", "steady");
  q.run(second, async () => void (ran = true));
  await until(() => second.status === "failed");
  assert.equal(ran, false);
  assert.deepEqual([...q.unsettled], [h(4)], "the mined approve is settled; the pending swap is not");
});

test("a lookup that fails keeps the key held", async () => {
  const jobs = new Jobs();
  const q = new KeyQueue("anon", async () => {
    throw new Error("429 from the RPC");
  });
  q.unsettled.add(h(5));
  let ran = false;
  const job = jobs.create("demo-swap", "anon");
  q.run(job, async () => void (ran = true));
  await until(() => job.status === "failed");
  assert.equal(ran, false);
  assert.match(job.error ?? "", /could not look up/);
  assert.equal(q.unsettled.size, 1);
});

test("a job's error is redacted and kept to one line", async () => {
  const jobs = new Jobs();
  const q = new KeyQueue("anon", async () => "mined");
  const job = jobs.create("demo-swap", "anon");
  q.run(job, async () => {
    throw new Error("request to https://rpc.example/key-abc failed\nstack line");
  });
  await until(() => job.status === "failed");
  assert.equal(job.error, "request to <url> failed");
});

test("a full queue refuses at once, before anything is queued", () => {
  const jobs = new Jobs();
  const q = new KeyQueue("steady", async () => "mined", 2);
  const never = new Promise<void>(() => {});
  q.run(jobs.create("demo-swap", "steady"), () => never);
  q.run(jobs.create("demo-swap", "steady"), () => never);
  assert.throws(() => q.run(jobs.create("demo-swap", "steady"), async () => {}), BusyError);
  assert.equal(q.depth, 2);
});

test("a key with a transaction the node holds unmined sends nothing, even after a restart", async () => {
  const jobs = new Jobs();
  const q = new KeyQueue("faucet", async () => "mined", 5, async () => 1);
  let ran = false;
  const job = jobs.create("faucet", "faucet");
  q.run(job, async () => void (ran = true));
  await until(() => job.status === "failed");
  assert.equal(ran, false);
  assert.match(job.error ?? "", /waiting to be mined/);
});

test("a job left with an unknown step says unknown, not failed or done", async () => {
  const jobs = new Jobs();
  const q = new KeyQueue("anon", async () => "pending");
  const job = jobs.create("demo-swap", "anon");
  q.run(job, async (_job, sent) => {
    sent({ what: "swap", status: "sent", hash: h(9) });
    throw new Error("timed out");
  });
  await until(() => job.status !== "running" && job.status !== "queued");
  assert.equal(job.status, "unknown");
});

test("the end callback sees each job's final status, even when the key held it back, and a throw there does not stop the queue", async () => {
  const jobs = new Jobs();
  let chain: TxState = "pending";
  const q = new KeyQueue("faucet", async () => chain);
  const ended: string[] = [];
  const first = jobs.create("claim", "faucet");
  q.run(first, async (_j, sent) => sent({ what: "deploy", status: "sent", hash: h(1) }), (j) => {
    ended.push(`first ${j.status}`);
    throw new Error("a bug in the callback");
  });
  await until(() => ended.length === 1);
  const second = jobs.create("claim", "faucet");
  q.run(second, async () => undefined, (j) => void ended.push(`second ${j.status} ${j.steps.length}`));
  await until(() => ended.length === 2);
  chain = "mined";
  const third = jobs.create("claim", "faucet");
  q.run(third, async () => undefined, (j) => void ended.push(`third ${j.status}`));
  await until(() => ended.length === 3);
  assert.deepEqual(ended, ["first unknown", "second failed 0", "third done"]);
});
