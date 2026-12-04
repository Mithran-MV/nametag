# ADR-0009: The game is the front door
Status: accepted · Date: 2026-12-04 · Decided by: the founder ("make it completely gamified like our Workverse project", on autopilot); the design on autopilot
Builds on: ADR-0008 (the village at `/play`)

## Decision
Nametag opens as a game. `/` is a walkable pixel town whose every move is a real Sepolia event, and everything a visitor can do on the site, they can do inside it.

- **Routes:**
  - `/` and `/play` show the game.
  - `/classic` keeps the landing page exactly as it was (tag `classic-ui`).
  - `/app` keeps the classic app.
  - If the game cannot start in a browser (no canvas or WebGL), `/` shows the classic landing page instead.
- **A title screen, as Workverse's login dialog.** You pick one of six characters. A line says what Nametag is, with links to the classic site and to the proof. The live town plays behind it. Nobody types a name: other visitors see you as "visitor", or by your ENS name once the hook has enrolled it. (As built, everyone shows as "visitor"; see "Presence carries no names" below.)
- **A bigger world with a following camera.**
  - The ADR-0008 village becomes the town centre of a 36 × 24 map.
  - A road from the south edge leads in past a bank, the faucet's home, and a forest frames the map.
  - The ground is a Phaser tilemap layer. Buildings, trees and props are sprites sorted by row, so characters walk behind them.
- **People you talk to, with real data.** Walking up to a place and pressing E opens a dialogue with its keeper, the way Workverse's computers and whiteboards open dialogs.
  - The knight at the gate is the hook. He quotes the fee tiers from `/api/status`.
  - The clerk runs the name-tag shop. The banker runs the faucet. The merchant at the cart runs the demo swaps. The archivist keeps the hall of records. The oracle answers over MCP. The blocked agent is in the lock-up.
  - Each fleet agent tells you its own record from `/api/agent`: score, grades, tier and ENS records.
  - A dialogue's main choice opens the app's own panel (swap, name tag, faucet, demo swaps, live feed, agents, MCP, refusal check), with the same transactions and receipts.
- **Quests are the core loop.** Each one is checked against chain events, never against clicks:
  1. Get test tokens at the bank: your ntUSD balance is above zero.
  2. Trade as a stranger: a swap from your account priced ANON (1.00%).
  3. Get a name tag: an `Enrolled` event for your account.
  4. Trade with your name: a swap from your account priced by your name. The reward is the fee you saved, against the 1.00% a stranger pays on the same amount.
  5. Watch a refusal: the lock-up's refusal check returns `AgentBlocked`.

  Without a wallet, the first quest is to send a demo agent from the cart and watch it pay at the gate. Every finished quest links its transaction.
- **A HUD:**
  - your character and tier;
  - the purse, which is the wallet: connect, the network, and ntUSD, ntETH and ETH balances;
  - the quest tracker;
  - a map menu that lists every place as a button, for the keyboard, screen readers and judges in a hurry;
  - the town crier, the event log with Etherscan links.
- **Other visitors, live.** Workverse's multiplayer, kept to presence:
  - Visitors' characters walk the same town in real time and can show emotes from a fixed list. There is no free-text chat, so a public demo cannot be used to post anything.
  - The transport is the `ws` package on the existing Node server at `/ws`, reached through Nametag's own Apache vhost with `upgrade=websocket`, which Apache 2.4.47 and later support with no extra module.
  - Each IP may hold a few connections at most, with a message rate limit and a size cap.
- **Phones:** tap to walk and to talk, as today, plus an on-screen stick.
- **Type:** Pixelify Sans (SIL OFL, `@fontsource/pixelify-sans`) for names, titles and dialogue; the panels keep the app's type.

## Why
- **The founder asked for it,** and Workverse (Bangkok 2024) is the founder's own prior work in this form.
- **Quests make the core loop the game.** The same swap that the hook prices is the step that finishes a quest, and the reward is the fee the visitor's own name tag saved. The game is the proof, played.
- **Not a fork of Workverse.**
  - The event requires code written during the event.
  - Workverse runs Phaser 3 and a Colyseus server.
  - Its office art is not CC0.

  So Nametag keeps its stack and takes Workverse's pattern: Phaser for the world, React for the dialogs, a login with a character, items that open dialogs, live presence and a mobile stick.
- **`ws` rather than Colyseus.** Presence is all the town needs: one process, one dependency, no schema layer.

## Not done
- No video, voice or free-text chat. No new partner (Workverse's chat used Push Protocol).
- No new contract or chain feature: every action is one the app already had.
- The classic pages stay as they are, for anyone who prefers them, and as the backup.

## As built (2026-12-04)
These are the differences from the decision above, each taken on autopilot during the build:
- **Six quests, in this order:**
  1. Watch the gate: the merchant's demo swap, seen at the gate.
  2. See a refusal: the lock-up's live dry run.
  3. Coins for the road.
  4. Trade as a stranger.
  5. Get a name tag.
  6. Trade with your name.

  The two that need no wallet come first, so every visitor can finish something.
- **The six characters** are creatures from the Tiny Dungeon sheet: the adventurer, slime, cyclops, crab, ghost and bat. Every human frame on the sheet is already a keeper or a fleet agent.
- **Presence carries no names.** Every other visitor shows as "visitor". A name would need a signature to prove, and presence asks for none.
- **The talk prompt** sits under the visitor's feet. The replay label sits on the town crier, not on the map.
