import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "nametag-locks-"));
process.env.NAMETAG_LOCK_DIR = dir;
const { holdKey } = await import("../src/lock.ts");

test("a key held by a live process cannot be taken", async () => {
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  try {
    writeFileSync(join(dir, "steady.lock"), String(other.pid));
    assert.throws(() => holdKey("steady"), /in use by process/);
  } finally {
    other.kill();
  }
});

test("a lock left by a process that has exited is taken over", () => {
  writeFileSync(join(dir, "sniper.lock"), "999999"); // no such process
  assert.doesNotThrow(() => holdKey("sniper"));
  assert.doesNotThrow(() => holdKey("sniper"), "holding it again in the same process is fine");
});

test("an empty or unreadable lock file counts as held, never as stale", () => {
  writeFileSync(join(dir, "anon.lock"), "");
  assert.throws(() => holdKey("anon"), /unreadable/);
});

test("a takeover already under way is not raced", async () => {
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  try {
    writeFileSync(join(dir, "mover.lock"), "999999");
    writeFileSync(join(dir, "mover.lock.takeover"), String(other.pid));
    assert.throws(() => holdKey("mover"), /taking over/);
  } finally {
    other.kill();
  }
});

test("a takeover left by a process that died is reported, not guessed at", () => {
  writeFileSync(join(dir, "keeper.lock"), "999999");
  writeFileSync(join(dir, "keeper.lock.takeover"), "999998");
  assert.throws(() => holdKey("keeper"), /stale takeover/);
});

test("of several processes racing for a dead lock, exactly one wins", async () => {
  writeFileSync(join(dir, "race.lock"), "999999");
  const code = "import('./ens/src/lock.ts').then((m) => { try { m.holdKey('race'); console.log('won'); setTimeout(() => {}, 1500); } catch { console.log('lost'); } })";
  const runs = Array.from({ length: 6 }, () => new Promise<string>((resolve) => {
    const p = spawn(process.execPath, ["--import", "tsx", "-e", code], { env: { ...process.env, NAMETAG_LOCK_DIR: dir } });
    let out = "";
    p.stdout.on("data", (b) => (out += b));
    p.on("exit", () => resolve(out.trim()));
  }));
  const results = await Promise.all(runs);
  assert.equal(results.filter((r) => r === "won").length, 1, results.join(","));
});
