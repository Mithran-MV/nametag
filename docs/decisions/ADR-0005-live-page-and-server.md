# ADR-0005: The live page, its server and the fleet regrowth
Status: accepted (on autopilot) · Date: 2026-12-04 04:00 IST · Decided by: autopilot, within SPEC section 3 and BUILD_PLAN module 4
Source: SPEC section 3 (`web/`, `keeper/`, `agents/`), section 6 (stand-ins) and section 7 (demo); BUILD_PLAN module 4; the midpoint gate (PRIZES, local), which found the demo's payer and LP were only our own accounts

## Decision
- **Two processes on the founder's server.**
  - `nametag`: the page, its JSON API, `/mcp`, the demo-swap runner and the visitor faucet, in one Node process (`server/`). It serves the built page from `web/dist`.
  - `nametag-keeper`: the keeper, as in module 3.

  Each process holds its keys alone (`ens/src/lock.ts`). Neither holds the deployer key.
- **Keys on the server:** `steady`, `anon` and the clone `steady-2` (in the runner), `faucet`, and `keeper`. Each is derived on the Mac from the deployer key (`ens/src/keys.ts`) and copied into the root-only env file as `NAMETAG_KEY_<LABEL>`. The refusal check needs no key: it is an `eth_call` from `sniper`'s address.
- **Reads come from chain on demand, with a short cache.** The server indexes the hook's events and the pool's `Swap` events from the deploy block, in 2,000-block chunks, and joins them by transaction. A name lookup goes through the Universal Resolver plus the hook's `agentOf` and `quote`. Pool totals come from StateView. The page has no agent values of its own.
- **`/mcp`** is stateless Streamable HTTP (`@modelcontextprotocol/sdk`), with two tools: `get_agent(name)` and `quote_fee(name, amount0)`. They use the same read functions as the page.
- **Demo swaps** ("swap as steady", "swap anonymously"):
  - one queue per key, a fixed size (100 ntUSD, alternating direction) and a required price limit;
  - limits in code: 150 a day in total, 6 an hour and 20 a day per IP, on top of each agent's own caps (`agents/src/caps.ts`);
  - below a floor (0.002 ETH of gas, or too few test tokens), a button is disabled and the page says why.
- **Visitor faucet:**
  - `TestToken.mint(visitor)` for ntUSD and ntETH; the token enforces its own once-a-day limit;
  - a gas drip of 0.003 Sepolia ETH when the visitor holds less than 0.002;
  - limits in code: one a day per address, 3 a day per IP, 60 a day in total;
  - the faucet wallet stops dripping below 0.03 ETH, and the page shows that state.
- **Regrowth** (SPEC section 3; DEMO 1:50–2:25): when a fleet agent is blocked and has no live clone, the runner picks the best-graded live fleet agent and enrolls that agent's provisioned clone (`steady-2`) from the clone's own account. The clone then trades the same small two-sided strategy at a slow, capped pace. `steady-2` is provisioned ahead from the Mac with `npm run ens:setup steady-2`.
- **Funding:** at most 0.3 Sepolia ETH in total from the deployer to the server wallets: about 0.2 to the faucet, and the rest to `steady-2` and the demo agents' top-ups.
- **Order:**
  1. server reads and `/mcp`
  2. the no-wallet demo swaps and refusal check
  3. the faucet and the visitor's own-wallet swap
  4. the regrowth
  5. the page's design pass
  6. the visitor subname claim, first on the SPEC cut list, with its own ADR
- **Tests:**
  - unit tests for the caps and the read functions;
  - a Playwright test of the visitor path against the live URL. It uses a fresh browser with no wallet for the demo swap, and an injected EIP-1193 provider holding a throwaway key for the own-wallet path.

## Why
- The event judges only projects with a live link anyone can use, and the midpoint gate found that today the fees move only between our own accounts. The visitor's own-wallet swap is what puts a third party into the loop, so it comes before the subname claim and the design pass.
- One process per key keeps nonces safe without a broker. The runner and the faucet share a process with the API, so a button press never crosses a process boundary carrying a key.
- Stateless MCP needs no session store, and every answer is read from chain at request time.

## Consequences
- New: `server/` (TypeScript), `web/` (Vite, React, viem) and a Playwright test. Versions go in docs/FACTS.md.
- `agents/src/caps.ts` gains `steady-2` and `faucet` limits.
- PROOF gains the live URL, the regrowth transactions and visitor swaps once they happen.
- Hosting follows the founder's server rules; no server details go in public files.

## Amended during the build (2026-12-04, on autopilot, after two money reviews)
- **Gas drips:** at most 30 a day in all, inside the faucet's 60 claims. A drip goes only to an account with no code, with the node's gas estimate, and is skipped above 250,000 gas. On Sepolia a transfer that creates an account costs 207,391 gas, not 21,000 (docs/FACTS.md). The faucet's limits live in `server/src/runner.ts`, beside the demo limits.
- **Unknown outcomes:** each key's queue keeps every hash with no receipt, and sends nothing while any is pending or while the node holds an unmined transaction for that key. Such a job shows as "unknown", never as done.
- **Per-IP limits:** an IPv6 visitor is keyed by its /64. POST bodies must be `application/json`.
- **One writer per key across machines:** once the server holds `steady`, `anon`, `steady-2` and `faucet`, the fleet scripts (`npm run agents:demo`) must not run elsewhere for those labels.
