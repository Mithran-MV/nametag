import { useEffect, useRef, useState } from "react";
import type * as Phaser from "phaser";

import { LiveView } from "../app/LiveView.tsx";
import { NameTagFlow } from "../app/NameTagFlow.tsx";
import { SwapPanel } from "../app/SwapPanel.tsx";
import { AgentsView, McpView } from "../app/Views.tsx";
import { NetworkPill, WalletButton, WalletPickerProvider } from "../app/WalletButton.tsx";
import { explorerOf, useLive } from "../data.tsx";
import { DemoSwap } from "../DemoSwap.tsx";
import { RefusalCheck } from "../Fleet.tsx";
import { ago, short } from "../format.ts";
import { Link } from "../router.tsx";
import { Logo } from "../Shell.tsx";
import { useWallet, WalletProvider } from "../walletContext.tsx";
import { COLS, HOME, PLACES, ROWS, SPOT, placeById, type Cell, type PlaceId } from "./village/map.ts";
import { Overlay } from "./village/overlay.ts";
import { accountsOf, ANON, beatOf, blockedNames, fleetWho, lastTiers, lineOf, MOVER, replayOf, rowId, unseen, type Cast, type Who } from "./village/story.ts";
import { startVillage, type Dir, type VillageScene } from "./village/VillageScene.ts";

/**
 * /play: the pool as a pixel village (ADR-0008). Phaser draws the village; React keeps the wallet, the
 * panels and the text. Every panel is the one the app at /app shows, and every move in the village is an
 * event the hook emitted on Sepolia.
 */
export default function PlayRoot() {
  useEffect(() => {
    document.title = "The village · Nametag";
  }, []);
  return (
    <WalletProvider>
      <WalletPickerProvider>
        <Village />
      </WalletPickerProvider>
    </WalletProvider>
  );
}

const KEYS: Record<string, Dir> = {
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
};
/** Spots for fleet agents the map has no home for (a clone grown after a block). */
const SPARE: Cell[] = [
  { x: 6, y: 10 },
  { x: 16, y: 10 },
  { x: 13, y: 11 },
];

type LogItem = { id: string; line: string; tx: string; time?: number; replay: boolean };

function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** A row's own block time, as a clock time: a beat that plays late (held behind a panel, or indexed a poll late) still says when it happened. */
function clockOf(time?: number): string {
  return time ? new Date(time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

function Village() {
  const { status, statusError, feed, refresh } = useLive();
  const { account, myName } = useWallet();
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [scene, setScene] = useState<VillageScene>();
  const [near, setNear] = useState<PlaceId | null>(null);
  const [open, setOpen] = useState<PlaceId | null>(null);
  const [log, setLog] = useState<LogItem[]>([]);
  const [failed, setFailed] = useState(false);
  /** The beat on the map is a replay of an earlier swap, not a live one. */
  const [replaying, setReplaying] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const reduced = useReducedMotion();
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);

  // The game is made once; everything that changes reaches it through the scene's methods.
  useEffect(() => {
    const host = hostRef.current;
    const layer = overlayRef.current;
    if (!host || !layer) return;
    const overlay = new Overlay(layer);
    let game: Phaser.Game | undefined;
    let dead = false;
    // Phaser cancels mousedown on its canvas, so a click would not focus the map by itself; the arrow keys need it.
    const focusMap = () => host.focus({ preventScroll: true });
    host.addEventListener("pointerdown", focusMap);
    try {
      const started = startVillage(host, {
        overlay,
        onNear: setNear,
        onOpen: setOpen,
        onBeat: (b, skipped) => {
          setLog((l) => [{ id: b.id, line: lineOf(b), tx: b.tx, time: b.time, replay: b.replay }, ...l.filter((x) => x.id !== b.id)].slice(0, 6));
          if (!skipped) setReplaying(b.replay);
        },
        onIdle: () => setReplaying(false),
        reduced: () => reducedRef.current,
      });
      game = started.game;
      // On its host element, so tooling and tests can step the loop without reaching into React.
      (host as HTMLElement & { __game?: Phaser.Game }).__game = game;
      void started.ready.then((s) => !dead && setScene(s));
    } catch {
      setFailed(true);
    }
    return () => {
      dead = true;
      host.removeEventListener("pointerdown", focusMap);
      game?.destroy(true);
      overlay.clear();
    };
  }, []);

  // The canvas follows the frame's size, at the screen's pixel density.
  useEffect(() => {
    const host = hostRef.current;
    if (!scene || !host) return;
    const fit = () => scene.fit(host.clientWidth, host.clientHeight, Math.min(window.devicePixelRatio || 1, 3));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    return () => observer.disconnect();
  }, [scene]);

  const castOf = (): Cast => ({
    fleet: status?.fleet ?? [],
    you: account,
    yourName: myName?.enrolled ? myName.name : undefined,
    accountOf: accountsOf(feed?.rows ?? []),
  });

  // Once the scene, the fleet and the feed are in: the regulars take their spots and the last swaps replay.
  useEffect(() => {
    if (!scene || !status || !feed?.ready || seen.current) return;
    const rows = feed.rows;
    const cast = castOf();
    const blocked = blockedNames(rows);
    const tiers = lastTiers(rows, cast);
    const regulars: { who: Who; home: Cell; tier?: ReturnType<typeof tiers.get> }[] = status.fleet.map((f, i) => {
      const who = fleetWho(f);
      return { who, home: blocked.has(f.name) ? SPOT.lockupCell : (HOME[f.label] ?? SPARE[i % SPARE.length]), tier: tiers.get(who.key) };
    });
    regulars.push({ who: ANON, home: HOME.anon, tier: "ANON" });
    if (rows.some((r) => r.kind === "swap" && /\(mover\)/.test(r.senderLabel ?? ""))) regulars.push({ who: MOVER, home: HOME.mover, tier: "ANON" });
    scene.cast(regulars);
    seen.current = new Set(rows.map(rowId));
    scene.play(replayOf(rows).map((r) => beatOf(r, cast, true)));
    // castOf reads the same values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, status, feed]);

  // New events: each plays as it arrives.
  useEffect(() => {
    if (!scene || !feed || !seen.current) return;
    const fresh = unseen(feed.rows, seen.current);
    if (fresh.length === 0) return;
    for (const r of fresh) seen.current.add(rowId(r));
    const cast = castOf();
    scene.play(fresh.map((r) => beatOf(r, cast)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, feed]);

  // The visitor's own character wears their name, once they have one.
  useEffect(() => {
    scene?.setYou(myName?.enrolled ? myName.label : "You");
  }, [scene, myName]);

  // A panel open: the village holds its beats, so nothing plays unseen behind it, and the visitor stops
  // walking, so a walk started before cannot arrive somewhere and swap this panel for another.
  useEffect(() => {
    scene?.pause(open !== null);
    if (open) scene?.halt();
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) {
      d.close();
      // The dialog hands focus back to what opened it; the "Open the …" prompt is gone by then, so the map takes it.
      if (!document.activeElement || document.activeElement === document.body) hostRef.current?.focus({ preventScroll: true });
    }
  }, [scene, open]);

  // Arrow keys or WASD walk, Enter, E or Space opens the place the visitor stands at. Only while the map has focus.
  useEffect(() => {
    if (!scene) return;
    const held: Dir[] = [];
    const sync = () => scene.setHeld(held.at(-1) ?? null);
    const onMap = (e: KeyboardEvent) => e.target === hostRef.current;
    const down = (e: KeyboardEvent) => {
      if (!onMap(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const d = KEYS[e.code];
      if (d) {
        e.preventDefault();
        if (!held.includes(d)) held.push(d);
        sync();
      } else if (e.code === "Enter" || e.code === "Space" || e.code === "KeyE") {
        e.preventDefault();
        scene.use();
      }
    };
    const up = (e: KeyboardEvent) => {
      const d = KEYS[e.code];
      if (!d) return;
      const i = held.indexOf(d);
      if (i >= 0) held.splice(i, 1);
      sync();
    };
    const release = () => {
      held.length = 0;
      sync();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    hostRef.current?.addEventListener("blur", release);
    const host = hostRef.current;
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
      host?.removeEventListener("blur", release);
    };
  }, [scene]);

  function close() {
    setOpen(null);
    refresh();
    hostRef.current?.focus({ preventScroll: true });
  }

  const explorer = explorerOf(status);
  const at = near ? placeById(near) : undefined;

  return (
    <div className="app village">
      <header className="app-bar">
        <div className="app-bar-row">
          <Logo />
          <nav className="app-tabs" aria-label="Views">
            <Link to="/play" className="app-tab" aria-current="page">
              Village
            </Link>
            <Link to="/app" className="app-tab">
              Classic app
            </Link>
          </nav>
          <div className="app-bar-end">
            <NetworkPill />
            <WalletButton />
          </div>
        </div>
      </header>

      <main className="village-main">
        <div className="village-stage">
          <div className="village-head">
            <h1>The village</h1>
            <p>
              The pool on Sepolia, as a street. The knight at the gate is the hook: every agent that trades walks up to him, gets its fee stamped, and its LP fee drops into
              the well. Nobody here moves unless the hook emitted an event.
            </p>
          </div>

          <div className="village-frame">
            <div
              ref={hostRef}
              className="village-map"
              tabIndex={0}
              role="application"
              aria-roledescription="village map"
              aria-label="The village. Walk with the arrow keys or W A S D. Enter opens the place you stand at."
              aria-describedby="village-help"
            />
            <div ref={overlayRef} className="village-overlay" />
            <div className="village-labels">
              {PLACES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  tabIndex={-1}
                  className={`v-label${near === p.id ? " v-label-near" : ""}`}
                  style={{ left: `${(p.label.x / COLS) * 100}%`, top: `${(p.label.y / ROWS) * 100}%` }}
                  onClick={() => {
                    scene?.goTo(p.id);
                    hostRef.current?.focus({ preventScroll: true });
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>
            {replaying && (
              <p className="village-replay" aria-hidden="true">
                Replay of earlier swaps
              </p>
            )}
            {at && !open && (
              <button type="button" className="village-prompt" onClick={() => setOpen(at.id)}>
                Open the {at.name.replace(/^The /, "").toLowerCase()} <kbd>E</kbd>
              </button>
            )}
            {failed && (
              <p className="village-failed" role="alert">
                The village could not start in this browser. Every place is in the list beside it.
              </p>
            )}
          </div>
          <p className="visually-hidden" aria-live="polite">
            {at && !open ? `You are at the ${at.name.replace(/^The /, "").toLowerCase()}. Press E to open it.` : ""}
          </p>
          <p id="village-help" className="village-help">
            Click the village, then walk with the arrow keys or WASD, or click where to go. Walk into a place, or press E beside it, to open it.
            {reduced && " Your system asks for less motion, so the cast moves without walking."}
          </p>
        </div>

        <aside className="village-side">
          <nav className="village-places" aria-labelledby="village-places-title">
            <h2 id="village-places-title">Places</h2>
            <ul>
              {PLACES.map((p) => (
                <li key={p.id}>
                  <button type="button" className={`village-place${near === p.id ? " is-near" : ""}`} onClick={() => setOpen(p.id)}>
                    <span className="village-place-name">{p.name}</span>
                    <span className="village-place-does">{p.does}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <section className="village-log" aria-labelledby="village-log-title">
            <h2 id="village-log-title">In the village</h2>
            {/* Always in the page, so the first line is announced too. */}
            <div aria-live="polite">
              {log.length === 0 ? (
                <p className="village-log-empty">
                  {!status && statusError
                    ? "The server did not answer, so the village is empty for now. It tries again on its own."
                    : feed?.ready === false
                      ? "The server is still reading the hook's events…"
                      : "Waiting for the hook's next event…"}
                </p>
              ) : (
                <ol>
                  {log.map((i) => (
                    <li key={i.id}>
                      <p>{i.line}</p>
                      <a href={`${explorer}/tx/${i.tx}`} target="_blank" rel="noreferrer">
                        {i.replay ? `Replayed, ${ago(i.time) || "earlier"}` : i.time ? `At ${clockOf(i.time)}` : "Just now"} · {short(i.tx, 4)} on Etherscan
                      </a>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        </aside>
      </main>

      <dialog
        ref={dialogRef}
        className="village-dialog"
        aria-labelledby="village-dialog-title"
        onClose={() => open && close()}
        onClick={(e) => e.target === e.currentTarget && close()}
      >
        {open && (
          <>
            <div className="village-dialog-head">
              <p id="village-dialog-title">{placeById(open).name}</p>
              <button type="button" className="button button-quiet button-small" onClick={close} autoFocus>
                Back to the village
              </button>
            </div>
            <div className="village-dialog-body">
              <Panel id={open} />
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}

function Panel({ id }: { id: PlaceId }) {
  const { status } = useLive();
  switch (id) {
    case "gate":
      return <SwapPanel />;
    case "shop":
      return <NameTagFlow />;
    case "board":
      return <LiveView />;
    case "hall":
      return <AgentsView />;
    case "oracle":
      return <McpView />;
    case "lockup":
      return (
        <div className="view">
          <RefusalCheck status={status} />
        </div>
      );
    case "demo":
      return (
        <div className="view">
          <div className="view-head">
            <h1>Demo swaps</h1>
            <p>No wallet needed. Each button sends one real swap on Sepolia from one of our demo agents. Go back to the village to watch it walk up to the gate.</p>
          </div>
          <DemoSwap showEmpty />
        </div>
      );
  }
}
