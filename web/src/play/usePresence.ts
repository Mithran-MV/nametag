import { useCallback, useEffect, useRef, useState } from "react";

import { EMOTE_GAP_MS, EMOTES, parseToClient, type Emote, type ToServer } from "./presence-protocol.ts";
import type { Cell } from "./village/map.ts";
import type { VillageScene } from "./village/VillageScene.ts";

export type Presence = {
  /** "live" once the socket said welcome; "off" if the server refused or is unreachable for now. */
  state: "connecting" | "live" | "off";
  /** Other visitors in town, not counting you. */
  others: number;
  move: (c: Cell) => void;
  emote: (e: Emote) => void;
};

/**
 * Other visitors, live: connects to /ws while `on` (the visitor is in town, past the title screen), draws
 * everyone else in the scene and sends your steps and emotes. It retries with a growing wait if the
 * connection drops, and stops if the server says the limits were hit.
 */
export function usePresence(scene: VillageScene | undefined, look: number, on: boolean): Presence {
  const [state, setState] = useState<Presence["state"]>("connecting");
  const [others, setOthers] = useState(0);
  const sock = useRef<WebSocket | null>(null);
  const lookRef = useRef(look);
  lookRef.current = look;

  useEffect(() => {
    if (!scene || !on || typeof WebSocket === "undefined") return;
    let stopped = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ids = new Set<string>();
    // This page's own id: a tick goes to everyone, so your own moves and emotes come back and are skipped.
    let self = "";
    const count = () => setOthers(ids.size);

    const connect = () => {
      setState("connecting");
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      sock.current = ws;
      ws.onopen = () => ws.send(JSON.stringify({ t: "hello", look: lookRef.current, ...scene.playerCell() } satisfies ToServer));
      ws.onmessage = (e) => {
        const m = parseToClient(e.data);
        if (!m) return;
        switch (m.t) {
          case "welcome":
            retry = 0;
            self = m.id;
            setState("live");
            for (const p of m.peers) {
              ids.add(p.id);
              scene.addPeer(p.id, p.look, p);
            }
            break;
          case "join":
            ids.add(m.peer.id);
            scene.addPeer(m.peer.id, m.peer.look, m.peer);
            break;
          case "tick":
            for (const [id, x, y] of m.moves) if (id !== self) scene.movePeer(id, { x, y });
            for (const [id, e] of m.emotes) if (id !== self) scene.emote(id, EMOTES[e]);
            break;
          case "leave":
            ids.delete(m.id);
            scene.removePeer(m.id);
            break;
        }
        count();
      };
      ws.onclose = (e) => {
        if (sock.current === ws) sock.current = null;
        ids.clear();
        scene.clearPeers();
        count();
        if (stopped) return;
        setState("off");
        // 1008: the server's limits closed it (too many messages); trying again at once would do the same.
        const wait = e.code === 1008 ? 60_000 : Math.min(30_000, 2_000 * 2 ** retry++);
        timer = setTimeout(connect, wait);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      // The old socket's late events must not touch the scene a new connection is already drawing.
      if (sock.current) sock.current.onclose = sock.current.onmessage = sock.current.onopen = null;
      sock.current?.close();
      sock.current = null;
      scene.clearPeers();
      setOthers(0);
    };
  }, [scene, on]);

  const send = useCallback((m: ToServer) => {
    const ws = sock.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  }, []);
  const move = useCallback((c: Cell) => send({ t: "move", x: c.x, y: c.y }), [send]);
  // The server drops emotes closer together than this, so the page does too: what you see is what others see.
  const lastEmote = useRef(0);
  const emote = useCallback(
    (e: Emote) => {
      const now = Date.now();
      if (now - lastEmote.current < EMOTE_GAP_MS) return;
      lastEmote.current = now;
      scene?.emote("you", EMOTES[e]);
      send({ t: "emote", e });
    },
    [scene, send],
  );
  return { state, others, move, emote };
}
