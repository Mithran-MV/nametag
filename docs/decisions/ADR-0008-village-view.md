# ADR-0008: A walkable 2D village on top of the live pool
Status: accepted · Date: 2026-12-04 · Decided by: the founder (a 2D, game-like view, with the current site kept as it is); the design on autopilot
Source: the stacks of three earlier ETHGlobal entries with a 2D world (below), read from their public repos and showcase pages on 2026-12-04

## Decision
A new page, `/play`, shows the pool as a small pixel village. Every route that exists today stays as it is, and tag `classic-ui` marks the site before this change.
- **The world:** a village street leads to a walled pool house. The knight at its gate is the hook. The well inside is the pool, and LP fees drop into it as coins.
- **The cast moves only on real events.** Each swap the hook priced, each grade and each block, read from `/api/feed`, sends that agent's character up the street. The gate stamps its fee, the coins fall into the well, and a blocked agent is turned away to the stocks. Nothing walks for decoration.
- **The visitor walks too.** Arrow keys or WASD, or click and tap to walk. Each place opens a panel that already exists in the app:
  - the gate: Swap
  - the name-tag shop: Get a name tag
  - the signpost: the no-wallet demo swaps
  - the notice board: Live
  - the stocks: the blocked agent and its refusal
  - the price board: MCP
- **A list of the same places sits beside the canvas** as plain buttons, so a keyboard or screen-reader user, or a judge in a hurry, reaches every panel without walking.
- **Stack:**
  - Phaser 4.2.1, mounted inside the existing React 19 + Vite app. React keeps the wallet, the forms and the panels, as Workverse did.
  - The page is its own lazy chunk, so the landing page and `/app` do not load Phaser.
- **Art:** Kenney's Tiny Town and Tiny Dungeon packs (CC0, licences in `web/public/assets/kenney/`), at 16 px, scaled ×3.

## Why
- **Earlier 2D entries put a world on top of a working product.**

  | Entry | Front end | 2D layer | Art |
  |---|---|---|---|
  | Industry.ai (Bangkok 2024) | Next.js 15, React 18, Tailwind, Radix, wagmi, OnchainKit | no engine: an HTML canvas, one office map image, agents that wander and speak in bubbles fed by a websocket | its own; the repo has no licence, so nothing here is reused |
  | DungeonHeim (Unite DeFi 2025) | Next.js, TypeScript | Phaser: a dungeon crawler with a 1 USDC stake | the repo is no longer public |
  | Workverse (Bangkok 2024, the founder's) | React 18, Vite, MUI, Redux | Phaser 3, Tiled maps, Colyseus for multiplayer, PeerJS video | a pixel office pack |

  - Nametag takes Industry.ai's idea, where every move is an agent's real action, and Workverse's split, with Phaser for the world and React for the panels.
- **Phaser 4 rather than a bare canvas:** sprites, tweens, input and scaling come built in.
- **The village does not replace the proof.**
  - The panels inside it are the same components, with the same receipts and Etherscan links.
  - The fees on the stamps come from the hook's events, not from the page.

## Not done
- No multiplayer (Colyseus): other visitors appear only through their swaps, as any agent does.
- No new contract, partner or server endpoint.
