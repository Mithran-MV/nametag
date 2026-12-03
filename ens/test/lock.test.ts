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
