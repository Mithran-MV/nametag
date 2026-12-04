import { useEffect, useRef, useState, type RefObject } from "react";

import type { Tier } from "../api.ts";
import { NetworkPill, WalletButton } from "../app/WalletButton.tsx";
import { TierChip } from "../Badge.tsx";
import { ago, short, units } from "../format.ts";
import { Link } from "../router.tsx";
import { useWallet } from "../walletContext.tsx";
import { EMOTE_NAMES, EMOTES, type Emote } from "./presence-protocol.ts";
import { currentQuest, type Quest } from "./quests.ts";
import { Sprite } from "./Sprite.tsx";
import { PROOF_URL } from "./Title.tsx";
import { PLACES, placeById, type PlaceId } from "./village/map.ts";

/** Closes a popover on Escape or a press outside it. */
function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && latest.current();
    const key = (e: KeyboardEvent) => e.key === "Escape" && latest.current();
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [ref, open]);
}

/** Your character, your name tag if the hook has enrolled one, and the tier the knight last stamped on you. */
export function PlayerCard({ look, tier }: { look: number; tier?: Tier }) {
  const { account, myName } = useWallet();
  const name = myName?.enrolled ? myName.name : account ? short(account, 4) : "Visitor";
  return (
    <div className="g-card g-player">
      <span className="g-player-face">
        <Sprite frame={look} size={40} />
      </span>
      <div className="g-player-text">
        <p className="g-player-name">{name}</p>
        {tier ? <TierChip tier={tier} /> : <p className="g-player-sub">{account ? (myName?.enrolled ? "Name tag on" : "No name tag yet") : "No wallet connected"}</p>}
      </div>
    </div>
  );
}

/** The quest in hand, a way to walk to it, and the full list with the transaction that finished each one. */
export function QuestTracker({ quests, explorer, open, onToggle, onGo }: { quests: Quest[]; explorer: string; open: boolean; onToggle: (open: boolean) => void; onGo: (place: PlaceId) => void }) {
  const box = useRef<HTMLElement>(null);
  useDismiss(box, open, () => onToggle(false));
  const q = currentQuest(quests);
  const done = quests.filter((x) => x.done).length;
  const named = quests.find((x) => x.id === "named");
  return (
    <section ref={box} className="g-card g-quest" aria-labelledby="g-quest-title">
      <p className="g-quest-count">
        Quests · {done} of {quests.length} done
      </p>
      <h2 id="g-quest-title" className="g-quest-title">
        {q ? q.title : "Every quest done"}
      </h2>
      <p className="g-quest-hint">{q ? q.hint : named?.note}</p>
      <div className="g-quest-actions">
        {q && (
          <button type="button" className="g-mini is-main" onClick={() => onGo(q.place)}>
            Go to the {placeById(q.place).name.replace(/^The /, "").toLowerCase()}
          </button>
        )}
        <button type="button" className="g-mini" aria-expanded={open} aria-controls="g-quest-list" onClick={() => onToggle(!open)}>
          {open ? "Hide quests" : "All quests"}
        </button>
      </div>
      {open && (
        <ol id="g-quest-list" className="g-quest-list">
          {quests.map((x) => (
            <li key={x.id} className={x.done ? "is-done" : undefined}>
              <span className="g-check" aria-hidden="true" />
              <span>
                <strong>{x.title}</strong>
                <span className="visually-hidden">{x.done ? ": done." : ": not done yet."}</span> {x.done ? (x.note ?? "") : x.hint}{" "}
                {x.tx && (
                  <a href={`${explorer}/tx/${x.tx}`} target="_blank" rel="noreferrer">
                    {short(x.tx, 4)}
                  </a>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The purse is the wallet: connect, the network, and what you hold. */
export function Purse() {
  const w = useWallet();
  return (
    <div className="g-card g-purse">
      <div className="g-purse-row">
        <NetworkPill />
        <WalletButton />
      </div>
      {w.account && w.balances && (
        <p className="g-purse-coins">
          <span>{units(w.balances.ntUSD, 6, 2)} ntUSD</span>
          <span>{units(w.balances.ntETH, 18, 4)} ntETH</span>
          <span>{units(w.balances.eth, 18, 4)} ETH</span>
        </p>
      )}
    </div>
  );
}

/** Every place as a button: the quick way round the town, and the one a keyboard or a screen reader uses. */
export function PlaceMenu({ near, quest, onPick, onChangeLook }: { near?: PlaceId; quest?: PlaceId; onPick: (id: PlaceId) => void; onChangeLook: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  return (
    <div ref={box} className="g-menu">
      <button type="button" className="g-card g-menu-button" aria-expanded={open} aria-controls="g-menu-panel" onClick={() => setOpen((o) => !o)}>
        <MapIcon /> Map
      </button>
      {open && (
        <nav id="g-menu-panel" className="g-card g-menu-panel" aria-label="Places in town">
          <ul>
            {PLACES.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={`g-place${p.id === near ? " is-near" : ""}`}
                  onClick={() => {
                    setOpen(false);
                    onPick(p.id);
                  }}
                >
                  <span className="g-place-name">
                    {p.name}
                    {p.id === quest && <span className="g-place-quest"> · quest</span>}
                  </span>
                  <span className="g-place-does">{p.does}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="g-menu-links">
            <button
              type="button"
              className="g-link"
              onClick={() => {
                setOpen(false);
                onChangeLook();
              }}
            >
              Change character or map
            </button>
            <Link to="/classic">Classic site</Link>
            <a href={PROOF_URL} target="_blank" rel="noreferrer">
              Proof
            </a>
          </p>
        </nav>
      )}
    </div>
  );
}

function MapIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1 3l4.5-1.5 5 1.5L15 1.5v11.5L10.5 14.5l-5-1.5L1 14.5z M5.5 1.5v11.5 M10.5 3v11.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export type LogItem = { id: string; line: string; tx: string; time?: number; replay: boolean };

/** A row's own block time as a clock time: a beat that plays late still says when it happened. */
const clockOf = (time?: number) => (time ? new Date(time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
const whenOf = (i: LogItem) => (i.replay ? `Replayed, ${ago(i.time) || "earlier"}` : i.time ? `At ${clockOf(i.time)}` : "Just now");

/** The town crier: the last event the hook emitted, in plain words, with the rest a press away. */
export function Crier({ log, explorer, empty, replaying }: { log: LogItem[]; explorer: string; empty: string; replaying: boolean }) {
  const [open, setOpen] = useState(false);
  const [latest, ...rest] = log;
  return (
    <section className="g-card g-crier" aria-labelledby="g-crier-title">
      <h2 id="g-crier-title" className="g-crier-title">
        Town crier
        {/* A replay is labelled where it plays, so earlier swaps never pass for live ones. The lines say "Replayed" too. */}
        {replaying && (
          <span className="g-crier-replay" aria-hidden="true">
            Replay<span className="g-wide"> of earlier swaps</span>
          </span>
        )}
      </h2>
      {/* Always in the page, so the first line is announced too. */}
      <div aria-live="polite">
        <p className="g-crier-line">{latest ? latest.line : empty}</p>
      </div>
      {latest && (
        <p className="g-crier-meta">
          <a href={`${explorer}/tx/${latest.tx}`} target="_blank" rel="noreferrer">
            {whenOf(latest)} · {short(latest.tx, 4)} on Etherscan
          </a>
          {rest.length > 0 && (
            <button type="button" className="g-link" aria-expanded={open} aria-controls="g-crier-list" onClick={() => setOpen((o) => !o)}>
              {open ? "Hide earlier" : `Earlier (${rest.length})`}
            </button>
          )}
        </p>
      )}
      {open && rest.length > 0 && (
        <ol id="g-crier-list" className="g-crier-list">
          {rest.map((i) => (
            <li key={i.id}>
              <p>{i.line}</p>
              <a href={`${explorer}/tx/${i.tx}`} target="_blank" rel="noreferrer">
                {whenOf(i)} · {short(i.tx, 4)}
              </a>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** A finished quest, for a few seconds, with the transaction that finished it. */
export function Toast({ quest, explorer, onDone }: { quest: Quest; explorer: string; onDone: () => void }) {
  const latest = useRef(onDone);
  latest.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => latest.current(), 7000);
    return () => clearTimeout(t);
  }, [quest]);
  return (
    <div className="g-toast" role="status">
      <p className="g-toast-kicker">Quest done</p>
      <p className="g-toast-title">{quest.title}</p>
      {quest.note && <p className="g-toast-note">{quest.note}</p>}
      {quest.tx && (
        <a href={`${explorer}/tx/${quest.tx}`} target="_blank" rel="noreferrer">
          {short(quest.tx, 4)} on Etherscan
        </a>
      )}
    </div>
  );
}

/** Who else is in town, live, and the emotes you can show them. Keys 1 to 6 on the map do the same. */
export function People({ state, others, onEmote }: { state: "connecting" | "live" | "off"; others: number; onEmote: (e: Emote) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  const line = state === "live" ? (others === 0 ? "Only you in town" : `${others} other visitor${others === 1 ? "" : "s"} here`) : state === "connecting" ? "Finding other visitors…" : "Other visitors are out of reach";
  return (
    <div ref={box} className="g-card g-people">
      <p className={`g-people-line is-${state}`}>
        <span className="g-people-dot" aria-hidden="true" />
        <span aria-live="polite">{line}</span>
      </p>
      <button type="button" className="g-mini" aria-expanded={open} aria-controls="g-emotes" onClick={() => setOpen((o) => !o)}>
        Emote
      </button>
      {open && (
        <div id="g-emotes" className="g-emotes" role="group" aria-label="Emotes">
          {(Object.keys(EMOTES) as Emote[]).map((e, i) => (
            <button key={e} type="button" className="g-emote" title={`${EMOTE_NAMES[e]} (${i + 1})`} aria-label={EMOTE_NAMES[e]} onClick={() => onEmote(e)}>
              {EMOTES[e]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
