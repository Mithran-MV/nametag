import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * One process per key on this machine (AGENTS.md: one owner per key and nonce sequence). A second
 * process that tries to sign with a key already held stops before sending anything. The lock is a file
 * holding the owner's pid, created atomically (written aside, then hard-linked into place, which fails
 * if the file exists), so it is never seen empty. A lock left by a process that has exited is taken
 * over under a second lock, so two processes can never both take the same stale lock. Released on
 * exit, Ctrl-C and SIGTERM. It cannot see another machine: the keeper and the fleet keys run in one
 * place only (the server).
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

/** Creates `f` holding this pid, or returns false if it already exists. */
function create(f: string): boolean {
  const tmp = `${f}.${process.pid}`;
  writeFileSync(tmp, String(process.pid));
  try {
    linkSync(tmp, f);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  } finally {
    unlinkSync(tmp);
  }
}

/** The pid in a lock file; undefined if the file is gone. Anything unreadable counts as held. */
function owner(f: string, what: string): number | undefined {
  let text: string;
  try {
    text = readFileSync(f, "utf8").trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
  const pid = Number(text);
  if (!/^[1-9][0-9]*$/.test(text) || !Number.isSafeInteger(pid)) throw new Error(`${what} lock ${f} is unreadable ("${text}"); treating it as held`);
  return pid;
}

export function holdKey(label: string): void {
  if (!/^[a-z0-9-]+$/.test(label)) throw new Error(`bad key label ${label}`);
  mkdirSync(dir, { recursive: true });
  const f = `${dir}${label}.lock`;
  if (held.has(f)) return;
  for (let i = 0; i < 3; i++) {
    if (create(f)) {
      held.add(f);
      return;
    }
    const pid = owner(f, `the ${label}`);
    if (pid === undefined) continue; // released in between: try again
    if (pid === process.pid) {
      held.add(f);
      return;
    }
    if (alive(pid)) throw new Error(`the ${label} key is in use by process ${pid}: one process per key`);

    // Stale: take it over under a second lock, and put our own in place before letting go of it.
    const t = `${f}.takeover`;
    if (!create(t)) {
      const tp = owner(t, `the ${label} takeover`);
      if (tp !== undefined && alive(tp)) throw new Error(`process ${tp} is taking over the stale ${label} lock`);
      if (tp !== undefined) throw new Error(`stale takeover lock ${t} left by process ${tp}, which has exited; remove it by hand once no ${label} process runs`);
      continue;
    }
    try {
      if (owner(f, `the ${label}`) === pid) unlinkSync(f);
      if (create(f)) {
        held.add(f);
        return;
      }
    } finally {
      unlinkSync(t);
    }
  }
  throw new Error(`could not take the ${label} key's lock; another process is starting with it`);
}

function release() {
  for (const f of held) {
    try {
      if (owner(f, "") === process.pid) unlinkSync(f);
    } catch {
      // already gone or replaced
    }
  }
  held.clear();
}

process.on("exit", release);
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
  process.once(signal, () => {
    release();
    process.exit(code);
  });
}
