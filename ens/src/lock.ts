import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * One process per key on this machine (AGENTS.md: one owner per key and nonce sequence). A second
 * process that tries to sign with a key already held stops before sending anything. The lock is a file
 * holding the owner's pid; a lock left by a process that has exited is taken over. Released on exit.
 * It cannot see another machine: the keeper and the fleet keys run in one place only (the server).
 */
const dir = process.env.NODE_TEST_CONTEXT && process.env.NAMETAG_LOCK_DIR
  ? `${process.env.NAMETAG_LOCK_DIR.replace(/\/$/, "")}/`
  : fileURLToPath(new URL("../../.state/locks/", import.meta.url));
const held = new Set<string>();

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function holdKey(label: string): void {
  if (!/^[a-z0-9-]+$/.test(label)) throw new Error(`bad key label ${label}`);
  mkdirSync(dir, { recursive: true });
  const f = `${dir}${label}.lock`;
  if (held.has(f)) return;
  if (existsSync(f)) {
    const pid = Number(readFileSync(f, "utf8"));
    if (pid && pid !== process.pid && alive(pid)) throw new Error(`the ${label} key is in use by process ${pid}: one process per key`);
    unlinkSync(f);
  }
  const fd = openSync(f, "wx"); // fails if another process took it in between
  writeSync(fd, String(process.pid));
  closeSync(fd);
  held.add(f);
}

process.on("exit", () => {
  for (const f of held) {
    try {
      unlinkSync(f);
    } catch {
      // already gone
    }
  }
});
