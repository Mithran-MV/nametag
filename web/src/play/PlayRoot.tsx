import "@fontsource/pixelify-sans/500.css";
import "@fontsource/pixelify-sans/700.css";

import { useEffect, useMemo, useRef, useState } from "react";
import type * as Phaser from "phaser";

import { api } from "../api.ts";
import { WalletPickerProvider } from "../app/WalletButton.tsx";
import { explorerOf, useLive } from "../data.tsx";
import { navigate } from "../router.tsx";
import { useWallet, WalletProvider } from "../walletContext.tsx";
import { Dialogue } from "./Dialogue.tsx";
import { Crier, People, PlaceMenu, PlayerCard, Purse, QuestTracker, Toast, type LogItem } from "./Hud.tsx";
import { Panel, PANEL_TITLE } from "./Panels.tsx";
import { EMOTES, type Emote } from "./presence-protocol.ts";
import { currentQuest, type Quest } from "./quests.ts";
import { Stick } from "./Stick.tsx";
import { agentTalk, keeperTalk, PROMPT, promptOfWho, type Choice, type Me, type PanelId, type Talk } from "./talk.ts";
import { keepLook, keepMap, recallLook, recallMap, Title } from "./Title.tsx";
import { usePresence } from "./usePresence.ts";
import { useQuests } from "./useQuests.ts";
import { COLS, HOME, PLACES, ROWS, SPARE, SPOT, placeById, type Cell } from "./village/map.ts";
import { Overlay } from "./village/overlay.ts";
import { accountsOf, ANON, beatOf, blockedNames, fleetWho, lastTiers, lineOf, MOVER, replayOf, rowId, unseen, type Beat, type Cast, type Who } from "./village/story.ts";
import { startVillage, type Dir, type Target, type VillageScene } from "./village/VillageScene.ts";

/**
 * The game (ADR-0009): Nametag's front door. Phaser draws the town; React keeps the wallet, the HUD, the
 * conversations and the app's own panels. Every move in town is an event the hook emitted on Sepolia, and
 * every quest is finished by a transaction, never by a click.
 */
export default function PlayRoot() {
  useEffect(() => {
    document.title = "Nametag: a town where every swap wears a name tag";
  }, []);
  return (
    <WalletProvider>
      <WalletPickerProvider>
        <Game />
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

type Open = Talk & { key: string };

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

function Game() {
  const { status, statusError, feed, refresh } = useLive();
  const { account, myName, balances } = useWallet();
  const hostRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const tagsRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [scene, setScene] = useState<VillageScene>();
  const [near, setNear] = useState<Target | null>(null);
  const [talk, setTalk] = useState<Open | null>(null);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [log, setLog] = useState<LogItem[]>([]);
  const [replaying, setReplaying] = useState(false);
  const [entered, setEntered] = useState(false);
  const [look, setLook] = useState(recallLook);
  const [map, setMap] = useState(recallMap);
  const mapRef = useRef(map);
  mapRef.current = map;
  const [questsOpen, setQuestsOpen] = useState(false);
  const [toast, setToast] = useState<Quest | null>(null);
  const seen = useRef<Set<string> | null>(null);
  /** Each conversation opened gets a number; an answer that arrives after it closed is dropped. */
  const talkSeq = useRef(0);
  /** The transactions of the visitor's own demo swap: its beat on the map finishes the first quest. */
  const demoSent = useRef(new Set<string>());
  const reduced = useReducedMotion();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  const explorer = explorerOf(status);
  const { quests, see } = useQuests({ status, feed, account, balances, myName }, setToast);
  const quest = currentQuest(quests);
  const presence = usePresence(scene, look, entered);
  const emoteRef = useRef(presence.emote);
  emoteRef.current = presence.emote;

  const me = useMemo((): Me => {
    const a = account?.toLowerCase();
    const last = a ? feed?.rows.find((r) => r.kind === "swap" && r.sender?.toLowerCase() === a) : undefined;
    return { name: myName?.enrolled ? myName.name : undefined, tier: last?.kind === "swap" ? last.tier : undefined };
  }, [account, feed, myName]);

  // Handlers the scene calls are read through refs: the game is made once and must always reach the latest state.
  const onBeat = useRef<(b: Beat, skipped?: boolean) => void>(() => {});
  onBeat.current = (b, skipped) => {
    setLog((l) => [{ id: b.id, line: lineOf(b), tx: b.tx, time: b.time, replay: b.replay }, ...l.filter((x) => x.id !== b.id)].slice(0, 8));
    if (!skipped) setReplaying(b.replay);
    if (!b.replay && demoSent.current.has(b.tx.toLowerCase())) {
      demoSent.current.clear();
      see({ watched: b.tx });
    }
  };
  const onMove = useRef<(c: Cell) => void>(() => {});
  onMove.current = presence.move;
  const onOpen = useRef<(t: Target) => void>(() => {});
  onOpen.current = (t) => openTalk(t);
  const closeTalkRef = useRef<() => void>(() => {});

  // The game is made once; everything that changes reaches it through the scene's methods.
  useEffect(() => {
    const host = hostRef.current;
    const layer = worldRef.current;
    const tags = tagsRef.current;
    if (!host || !layer || !tags) return;
    const overlay = new Overlay(tags, layer);
    let game: Phaser.Game | undefined;
    let dead = false;
    // Phaser cancels mousedown on its canvas, so a click would not focus the map by itself; the arrow keys need it.
    // Walking off also ends a conversation.
    const press = () => {
      host.focus({ preventScroll: true });
      closeTalkRef.current();
    };
    host.addEventListener("pointerdown", press);
    try {
      const started = startVillage(host, {
        overlay,
        layer,
        onNear: setNear,
        onOpen: (t) => onOpen.current(t),
        onBeat: (b, skipped) => onBeat.current(b, skipped),
        onIdle: () => setReplaying(false),
        reduced: () => reducedRef.current,
        onMove: (c) => onMove.current(c),
      }, mapRef.current);
      game = started.game;
      // On its host element, so tooling and tests can step the loop without reaching into React.
      (host as HTMLElement & { __game?: Phaser.Game }).__game = game;
      void started.ready.then((s) => !dead && setScene(s));
    } catch {
      // No way to draw the town in this browser: the classic site has everything the game has.
      history.replaceState(null, "", "/classic");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
    return () => {
      dead = true;
      host.removeEventListener("pointerdown", press);
      game?.destroy(true);
      overlay.clear();
    };
  }, []);

  // The canvas fills the screen, at the screen's pixel density.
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

  // Your character: the one you picked, wearing your name once the hook has enrolled it.
  useEffect(() => {
    scene?.setLook(look);
  }, [scene, look]);
  useEffect(() => {
    scene?.setYou(myName?.enrolled ? myName.label : "You");
  }, [scene, myName]);

  // A panel open: the town holds its beats, so nothing plays unseen behind it, and the visitor stops walking.
  useEffect(() => {
    scene?.pause(panel !== null);
    if (panel) scene?.halt();
    const d = dialogRef.current;
    if (!d) return;
    if (panel && !d.open) d.showModal();
    if (!panel && d.open) {
      d.close();
      if (!document.activeElement || document.activeElement === document.body) hostRef.current?.focus({ preventScroll: true });
    }
  }, [scene, panel]);

  // Arrow keys or WASD walk, Enter, E or Space talks to whoever the visitor stands beside. Only while the map has focus.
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
      } else if (/^Digit[1-6]$/.test(e.code)) {
        e.preventDefault();
        emoteRef.current((Object.keys(EMOTES) as Emote[])[Number(e.code.slice(5)) - 1]);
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
    const host = hostRef.current;
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    host?.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
      host?.removeEventListener("blur", release);
    };
  }, [scene]);

  // Into the town: the map takes focus so the keys walk at once.
  useEffect(() => {
    if (entered) hostRef.current?.focus({ preventScroll: true });
  }, [entered]);

  function openTalk(t: Target) {
    scene?.halt();
    setQuestsOpen(false);
    const seq = ++talkSeq.current;
    let n = 0;
    const show = (x: Talk) => talkSeq.current === seq && setTalk({ ...x, key: `${seq}.${n++}` });
    if (t.kind === "place" && t.id !== "lockup") show(keeperTalk(t.id, status, me));
    else if (t.kind === "place") {
      // The lock-up runs the refusal live: a dry run of the blocked agent's swap, from its own account.
      show({ ...keeperTalk("lockup", status, me), lines: ["…"] });
      api.refusal().then(
        (r) => {
          show(keeperTalk("lockup", status, me, r));
          if (r.refused) see({ refusal: true });
        },
        () => show(keeperTalk("lockup", status, me)),
      );
    } else {
      const who = t.who;
      show(agentTalk(who, undefined, status));
      if (who.role === "fleet" && who.name)
        api.agent(who.name).then(
          (a) => show(agentTalk(who, a, status)),
          () => show({ ...agentTalk(who, undefined, status), lines: ["I can't read my own record right now. The archivist in the hall keeps it."] }),
        );
    }
  }

  function closeTalk() {
    if (!talk) return;
    talkSeq.current++;
    setTalk(null);
    hostRef.current?.focus({ preventScroll: true });
  }
  closeTalkRef.current = closeTalk;

  function choose(c: Choice) {
    if ("open" in c) {
      talkSeq.current++;
      setTalk(null);
      setPanel(c.open);
    } else if ("say" in c) setTalk((t) => t && { ...t, lines: c.say, key: `${t.key}+` });
    else if ("href" in c) {
      if (c.href.startsWith("/")) navigate(c.href);
      else window.open(c.href, "_blank", "noopener,noreferrer");
    } else if ("quests" in c) {
      closeTalk();
      setQuestsOpen(true);
    } else closeTalk();
  }

  function closePanel() {
    setPanel(null);
    refresh();
    hostRef.current?.focus({ preventScroll: true });
  }

  // The town behind the title turns into the map as it is picked.
  useEffect(() => {
    scene?.setTheme(map);
  }, [scene, map]);

  // Turning reduced motion on or off while playing redraws the light and weather to match.
  const drawnMotion = useRef(reduced);
  useEffect(() => {
    if (!scene || drawnMotion.current === reduced) return;
    drawnMotion.current = reduced;
    scene.motionChanged();
  }, [scene, reduced]);

  function enter() {
    keepLook(look);
    keepMap(map);
    setEntered(true);
  }

  const prompt = !entered || talk || panel || !near ? null : near.kind === "place" ? PROMPT[near.id] : promptOfWho(near.who);
  const marker = entered && quest ? placeById(quest.place).label : undefined;
  const empty = !status && statusError ? "The server did not answer, so the town is quiet for now. It tries again on its own." : feed?.ready === false ? "Reading the hook's events…" : "Waiting for the hook's next event…";

  return (
    <div className={`game${entered ? " is-in" : ""}${talk ? " is-talking" : ""}`}>
      <div
        ref={hostRef}
        className="game-map"
        tabIndex={entered ? 0 : -1}
        inert={!entered}
        role="application"
        aria-roledescription="town map"
        aria-label="The town. Walk with the arrow keys or W A S D. Press E to talk to whoever you stand next to. The Map button lists every place."
      />
      <div className="game-world-clip" aria-hidden="true" inert={!entered}>
        <div ref={worldRef} className="game-world">
          <div className="game-labels">
            {PLACES.map((p) => (
              <button
                key={p.id}
                type="button"
                tabIndex={-1}
                className={`v-label${near?.kind === "place" && near.id === p.id ? " v-label-near" : ""}`}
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
          {marker && <span className="g-marker" style={{ left: `${(marker.x / COLS) * 100}%`, top: `${(marker.y / ROWS) * 100}%` }} />}
          <div ref={tagsRef} className="game-tags" />
          {/* Under the visitor's feet, as games show what a key does here. Screen readers hear it from the live line below. */}
          {prompt && near && (
            <button type="button" tabIndex={-1} className="g-prompt" onClick={() => openTalk(near)}>
              {prompt} <kbd>E</kbd>
            </button>
          )}
        </div>
      </div>

      {entered && (
        <div className="game-hud">
          <div className="hud-tl">
            <PlayerCard look={look} tier={me.tier} />
            <QuestTracker
              quests={quests}
              explorer={explorer}
              open={questsOpen}
              onToggle={setQuestsOpen}
              onGo={(id) => {
                setQuestsOpen(false);
                scene?.goTo(id);
                hostRef.current?.focus({ preventScroll: true });
              }}
            />
            {toast && <Toast quest={toast} explorer={explorer} onDone={() => setToast(null)} />}
          </div>
          <div className="hud-tr">
            <Purse />
            <PlaceMenu near={near?.kind === "place" ? near.id : undefined} quest={quest?.place} onPick={(id) => openTalk({ kind: "place", id })} onChangeLook={() => setEntered(false)} />
            <People state={presence.state} others={presence.others} onEmote={presence.emote} />
          </div>
          <div className="hud-bl">
            <Crier log={log} explorer={explorer} empty={empty} replaying={replaying} />
          </div>
          <Stick onDir={(d) => scene?.setHeld(d)} />
        </div>
      )}

      {talk && <Dialogue key={talk.key} talk={talk} reduced={reduced} onChoose={choose} onClose={closeTalk} />}
      {!entered && <Title look={look} onLook={setLook} map={map} onMap={setMap} onEnter={enter} />}

      <p className="visually-hidden" aria-live="polite">
        {prompt ? `${prompt}: press E.` : ""}
      </p>

      <dialog ref={dialogRef} className="village-dialog" aria-labelledby="village-dialog-title" onClose={() => panel && closePanel()} onClick={(e) => e.target === e.currentTarget && closePanel()}>
        {panel && (
          <>
            <div className="village-dialog-head">
              <p id="village-dialog-title">{PANEL_TITLE[panel]}</p>
              <button type="button" className="button button-quiet button-small" onClick={closePanel} autoFocus>
                Back to town
              </button>
            </div>
            <div className="village-dialog-body">
              <Panel id={panel} onDemoSent={(hashes) => hashes.forEach((h) => demoSent.current.add(h.toLowerCase()))} />
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
