# Nametag

A Uniswap v4 hook that sets each swap's fee from who is swapping, and refuses swaps from agents whose trades have hurt the pool's LPs.

- A swap that names no agent pays **1.00%**.
- An agent that swaps under its ENS name, linked both ways to its ERC-8004 registry entry and enrolled from its own account, pays **0.30%**.
- The hook grades each of that agent's trades over the five blocks that follow it. A trade is toxic if the pool's price moved past its execution price, in its favour, by more than 0.30%: the move an informed trader profits from at the LPs' expense. A good record earns **0.05%**, within an allowance that benign volume earns.
- Toxic trades lower the score. At the floor, the hook blocks the name, the account and the registry entry for good, and their next swap under that name **reverts with `AgentBlocked`**.

Every fee goes to the pool's LPs. A keeper writes each agent's score into its ENS record (`nametag.score`), where any app or agent can read it before trading with it.

What that buys an LP, measured on one simulated order flow ([below](#what-the-lp-gets-the-simulation)):
- The Nametag pool's LP did better than a static 0.30% pool's in 39 of 40 runs, because unnamed flow and the arbitrageur pay 1.00%.
- It did worse than a flat 1.00% pool's in all 40, because Nametag charges enrolled agents 0.30%, or 0.05% with a good record, where the flat pool charges them 1.00%.

Nametag bets that those agents will choose the cheaper pool. The simulation holds flow fixed, so it does not test that bet.

**Live: [nametag.hacklabs.in](https://nametag.hacklabs.in).** The page opens as a pixel town on Sepolia, built with Phaser 4, Kenney's CC0 tiles and the Pixelify Sans font (SIL OFL). Pick a character and one of five maps (meadow, autumn, snow, night or crypt), and walk in. The maps are the same town in another light, so everything below works in each.
- The knight at the gate is the hook. An agent walks up to him only when the hook emitted an event for it, and he stamps the fee the hook charged.
- The people in town talk with real data. The banker hands out free test tokens. The clerk sells name tags: an ENS name plus an ERC-8004 entry. The merchant sends a demo agent to swap, with no wallet needed. The blocked agent in the lock-up runs its refused swap live. Each fleet agent tells you its own record.
- Six quests walk you through the core loop, and a transaction finishes each one, never a click. Without a wallet you can finish two: watch your demo swap reach the gate, and watch the refusal. The last quest shows the fee your own name tag saved on your own swap.
- Other visitors walk the same town live and can wave.

The classic landing page is at [/classic](https://nametag.hacklabs.in/classic), and the app at [/app](https://nametag.hacklabs.in/app). The app takes any browser wallet that announces itself through EIP-6963, such as MetaMask, Rabby or Coinbase Wallet. In the app you can:
- claim free test tokens and swap yourself;
- claim a name like `you.nametag.eth` in the Name tag tab, enroll it and swap under it;
- see every event (Live), look up any agent's record (Agents), and ask what agents ask over MCP at `https://nametag.hacklabs.in/mcp` (MCP).

Every place in the town opens one of the app's own panels, with the same transactions.

Built during ETHGlobal Agentic Markets (December 2026), on Sepolia only. On chain so far:
- a swap at each fee tier
- an agent blocked after two toxic trades, then refused on chain, its ENS agent records pruned; the name stays, showing its last score
- a clone enrolled from its own key, trading at the enrolled fee
- the visitor path, run end to end by the browser test from a fresh wallet: test tokens, a swap, then a name of its own, enrolled and swapping under it

Every transaction is linked in [docs/PROOF.md](docs/PROOF.md), and `node scripts/check-proof.mjs` re-checks it against Sepolia with no keys.

## How it works

Every swap through the Nametag pool:

1. names an ENS node in `hookData`, or nothing (anonymous);
2. counts as that agent only if the account submitting the swap is the one the name was enrolled to;
3. reverts `AgentBlocked(node)` if that agent is blocked;
4. grades a few earlier agent trades whose window has closed, by comparing each trade's execution price with the pool's block-open prices over the following blocks;
5. pays a fee by tier: anonymous 1.00%, enrolled 0.30%, a good record 0.05% (within an allowance earned by benign volume);
6. sends that fee to the pool's LPs.

Where each step is in the code (permalinks to one commit):
- Who is swapping: [`_identify`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L368-L377) reads the node from `hookData` and applies it only if the submitter is the enrolled account.
- The refusal: [`AgentBlocked`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L317) reverts before any grading, in [`_beforeSwap`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L307-L333).
- The price: [`_tierFor`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L382-L390) picks the tier and [`_feeOf`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L409-L413) its fee, which the pool charges through [`OVERRIDE_FEE_FLAG`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L332), so it accrues to the LPs.
- The grade: [`_markout`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L463-L475) compares the execution price with the window's block-open prices, recorded by [`_snapshot`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L536-L547); [`_applyGrade`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L479-L499) moves the score and the allowance, and [`_block`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L502-L507) blocks the node, the account and the agentId for good.
- Enrolment: [`enroll`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L559-L569) checks the ENS name and the ERC-8004 entry both ways; [`refresh`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L588-L597) unenrolls a name whose links broke.
- The keeper: [`writeScore`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/keeper/src/keeper.ts#L163-L180) mirrors the score into ENS; [`prune`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/keeper/src/keeper.ts#L182-L199) clears a blocked fleet name's records and unenrolls it.
- The regrowth: [`nextMove`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/server/src/regrow.ts#L33-L45) decides when the clone enrolls and trades; [`couldReachFloor`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/server/src/swaps.ts#L42-L45) stops the page's demo swaps before they could get `steady` blocked.
- Visitor names: [`claimName`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/server/src/runner.ts#L406-L491) checks the visitor's signature and the caps before the page's wallet creates the name.

A keeper mirrors each agent's score into its ENS record and prunes a blocked fleet agent's name. Once a fleet agent is blocked, the server enrolls a clone, `steady-2`, from the clone's own key. The clone inherits no score and starts at the enrolled fee, like any new agent. A blocked agent can still swap without naming itself, at the anonymous 1.00% fee, like anyone else. A visitor's own wallet swaps without a name at first, so it pays the anonymous fee too. A visitor can then claim `<label>.nametag.eth`: the page creates the name on a resolver the visitor holds, and the visitor's wallet registers it with ERC-8004, links the two, enrolls and swaps at the enrolled fee.

More detail:
- [SPEC.md](SPEC.md): the full protocol, data layouts and trust assumptions
- [docs/FACTS.md](docs/FACTS.md): verified addresses and versions
- [docs/decisions/](docs/decisions/): why each design choice was made
- [FEEDBACK.md](FEEDBACK.md): what slowed us down in Uniswap v4

## What the LP gets: the simulation

The same seeded order flow runs through a static 0.30% pool, the Nametag pool and a flat 1.00% pool: honest agents, an anonymous trader, an informed agent that trades one block before price news, and an arbitrageur that keeps each pool near a fair price. The LP's result for each swap is its fee plus what it gained or lost against the fair price a few blocks later. It runs in Foundry against the hook's own code with the live parameters (`npm run sim`, no keys). The text below is written by the script from its output. The method, both settings and what the simulation leaves out are in [docs/PROOF.md](docs/PROOF.md#the-lp-simulation).

<!-- sim:headline:start: written by scripts/sim-report.mjs from sim/results.jsonl; do not edit by hand -->

**±2% news.** Over 20 runs of 3,000 blocks each, the LP's net result was a mean of −3,203 ntUSD a run in the static 0.30% pool, −1,084 in the Nametag pool and 1,147 in the flat 1.00% pool (runs ranged from −5,445 to −1,806, from −2,794 to 238, and from −690 to 2,539). The Nametag pool's LP did better than the static pool's by 2,119 ntUSD a run on average, and better in 20 of 20 runs. It did worse than the flat pool's by 2,232 ntUSD a run on average, and worse in 20 of 20 runs.
- Of the difference from the static pool, 1,813 ntUSD (85.5%) is the arbitrageur's row, 565 (26.7%) the anonymous trader's and −258 (−12.2%) the named flow's. The first two pay the anonymous 1.00% instead of 0.30%, and the arbitrageur trades less often. The anonymous trader's part holds only if that flow stays at 1.00% (SPEC section 5). So this gain comes from charging unnamed flow 1.00%, not from grading.
- Against the flat 1.00% pool, the honest agents' row is 2,203 ntUSD lower in the Nametag pool: 98.7% of the difference between the two. The honest agents pay 1.00% in the flat pool, and in the Nametag pool 0.30% as enrolled agents or 0.05% inside an allowance they earned: they paid 2,501 ntUSD in fees a run in the flat pool and 298 in the Nametag pool, 88.1% less. The arbitrageur's row was −1,996 in the Nametag pool and −1,997 in the flat pool, and the anonymous trader's 829 and 829: both pay 1.00% in both pools. The informed agent's row was −303 and −273. So, with the flow held fixed, a flat 1.00% pool earns the LP more than the Nametag pool, and the difference is mostly the lower fees Nametag charges enrolled agents. Nametag's case against a flat 1.00% pool is that named, benign flow would choose the cheaper fee, or avoid a pool that charges it 1.00%. The simulation holds flow fixed, so it does not test that.
- Before fees, the LP lost 6,076 ntUSD to price moves (its markout loss) in the static pool, 6,047 in the Nametag pool and 6,048 in the flat pool, within 0.5% of each other. So the differences between the pools are fee income, not smaller losses. With the flow held fixed, the informed agent's trades still happen in every pool.
- On the named flow alone (honest agents and the informed agent), the LP's net was 341 ntUSD in the static pool and 83 in the Nametag pool, lower by 258. The honest agents paid 450 ntUSD less in fees (60.2% of what they paid in the static pool), and with the same flow that discount comes out of the LP's income. The informed agent's row moved from −479 to −303 ntUSD when, once blocked, it traded with no name at 1.00%, and to −478 when it came back under new identities instead.
- When the informed agent came back under a new identity each time it was blocked, the LP lost to it about what it loses in the static pool: −478 ntUSD a run in `nametag-rotate`, against −479. Identity rotation, which costs nothing on Sepolia, cancels the hook's protection from informed flow (SPEC section 5).
- At the honest agents' measured LP net per ntUSD traded in the Nametag pool, their volume there would have to be 67.0% higher for the named flow to earn the LP what it earns in the static pool, and 578.7% higher for the Nametag pool's LP to earn what the flat pool's LP earns if the flat pool keeps its flow. The simulation keeps volume fixed (SPEC section 5), so it does not show whether a lower fee brings that volume, or whether a 1.00% fee drives it away.
- Grading in the Nametag pool: 142 of 9,017 honest trades graded toxic (a false-toxic rate of 1.6%), and 0 of 60 honest agents were blocked. 54 of 83 of the informed agent's named trades graded toxic (65.1%); it was blocked in 20 of 20 runs. 75.7% of the honest agents' named trades were priced TRUSTED (0.05%).

![LP net by flow, ±2% news](sim/lp-net.svg)

<!-- sim:headline:end -->

## Quickstart

Needs [Foundry](https://getfoundry.sh) (tested with forge 1.9.0, stable), Node 22.12 or later, and git.

```bash
git clone --recurse-submodules https://github.com/Mithran-MV/nametag.git
cd nametag
forge test --no-match-path 'test/fork/*'
```

These tests need no keys and no network. They run against a local v4 PoolManager deployed from its canonical bytecode. If you cloned without `--recurse-submodules`, run `git submodule update --init --recursive` first. Dependency pins (v4-core, v4-periphery, OpenZeppelin, forge-std, hookmate) are listed in [docs/FACTS.md](docs/FACTS.md).

The fork tests run `enroll` and `refresh` against the real Sepolia names, the ENS Universal Resolver and the ERC-8004 registry. They need network access and no keys. They use `RPC_URL` if it is set, else the public Sepolia RPC in `deployments/sepolia.json`. They fork the latest block, because free public endpoints serve only recent state. With an archive endpoint, set `FORK_BLOCK` to replay a fixed block.

```bash
forge test --match-path 'test/fork/*'
```

If a fork fails, Foundry's error can include the RPC URL, so use an endpoint without a key in its URL when you share output.

The TypeScript side (ENS setup, the agents, the keeper and the page's server) has its own tests:

```bash
npm ci
npm run test:ts
npm run typecheck
```

The live page and its server run locally without any key. Reads, the feed, name lookups and `/mcp` work. The demo-swap buttons and the faucet show as not set up, because only the hosted server holds those wallets.

```bash
npm run web:build
npm run server                    # http://127.0.0.1:3310 (PORT to change it)
```

The simulation re-runs with no keys and no network, in about ten minutes, and `check-proof` compares the output byte for byte with the committed results:

```bash
node scripts/check-proof.mjs          # every PROOF claim against Sepolia, no keys
node scripts/check-proof.mjs --rerun  # the same, plus the simulation re-run
```

Gas per swap on Sepolia's own gas schedule, against a plain 0.30% pool with no hook. It forks Sepolia with anvil, needs no keys and takes about four minutes:

```bash
npm run gas
```

The browser test walks the visitor path: a demo swap with no wallet, then an injected wallet that claims test tokens, swaps, claims an `e2e-…` name, registers, links and enrolls it, and swaps under it. It sends real Sepolia transactions, so by default it runs against the live page. It needs Chrome installed.

```bash
npm run test:e2e                  # NAMETAG_URL=http://127.0.0.1:3310 to point it at a local server
```

### Running it on Sepolia yourself

None of this is needed to check anything: [docs/PROOF.md](docs/PROOF.md) links every transaction. Each step writes to chain, so it needs a funded Sepolia key in `.env` (copy `.env.example`): `DEPLOYER_PRIVATE_KEY`, plus `RPC_URL` and `ETHERSCAN_API_KEY` for the deploy. Every step reads and writes addresses in `deployments/sepolia.json`, and each refuses to run while its account has a transaction pending.

```bash
forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --slow --verify   # tokens, mined hook, pool, seeded LP
npm run check:deployments         # every contract address has code and the pool is initialized (no key needed)
npm run ens:setup steady sniper   # parent name, agent subnames, ERC-8004 entries, records, keeper roles (idempotent)
npm run ens:setup -- --keeper     # only the keeper's setter roles, for a key added later (never rewrites a pruned name)
npm run fleet:fund                # gas and test tokens for the fleet (idempotent)
npm run keeper                    # leave running: checkpoints, grades, score records, prunes
npm run agents:demo               # the scripted run: a swap at each tier, a block, a refused swap
```

Fleet and keeper keys are derived from the deployer key (`ens/src/keys.ts`), or read from `NAMETAG_KEY_<LABEL>` where the deployer key must not be present. The hosted server and keeper hold only those keys, never the deployer key, and the server refuses to start if it sees one. Each agent has a per-swap, daily-count and daily-notional cap in `agents/src/caps.ts`. To run the page's signing paths locally with keys derived from your own `.env`, use `NAMETAG_LOCAL=1 npm run server`. Run it only while no other machine is using those keys, since each key must have a single writer.

What the Solidity tests cover, by file: `PoolBinding` (one pool, `WrongPool`), `Snapshots` (block-open prices), `Pricing` and `Tiers` (who is swapping, fee tiers, LP fees), `Grading` (markouts, allowance), `Blocking` (`AgentBlocked`, `PreviouslyBlocked`, `NotTheAccount`, the swap that blocks its own agent), `Lock` (`Locked`), `DnsName` (name encoding and namehash), `RefreshLookups` (`refresh` cannot be starved of gas or made to revert by a resolver), `Gas`, `sim/Simulation` (the simulation's books: every swap's tokens are accounted for, every pool gets the same flow, a seed reproduces its run), and under `test/fork/`: `EnrollFork` and `EnrollLiveFork` (each `enroll` refusal and `refresh` path on real Sepolia links).

## Live on Sepolia

- The hook, `NametagHook`: [0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0](https://sepolia.etherscan.io/address/0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0#code), source verified. Its one pool, id `0x58c81bf9a8fe586f0835c8e03781d35dd618817ab6d78e016c91ce8b5c2f62d1`, lives in Uniswap's Sepolia PoolManager, [0xE03A1074c86CFeDd5C142C4F04F1a1536e203543](https://sepolia.etherscan.io/address/0xE03A1074c86CFeDd5C142C4F04F1a1536e203543).
- ntUSD, ntETH and every other address, with verification links: [docs/PROOF.md](docs/PROOF.md#deployed).
- `nametag.eth`: the parent name, registered through the ENSv2 ETHRegistrar.
- The page: [nametag.hacklabs.in](https://nametag.hacklabs.in), which is the town. The classic landing page is at [/classic](https://nametag.hacklabs.in/classic), and the app at [/app](https://nametag.hacklabs.in/app). Its MCP endpoint is `https://nametag.hacklabs.in/mcp`, a stateless Streamable HTTP server with two tools: `get_agent` and `quote_fee`.
- `steady.nametag.eth` (ERC-8004 agent 11532), `sniper.nametag.eth` (agent 11550) and `steady-2.nametag.eth` (agent 11557): the fleet agents with identities. Their records carry the account, the ENSIP-25 link, `agent-context` with the pool and hook, `agent-endpoint[mcp]`, `payment-preference` (ntUSD) and `nametag.score`. `sniper` is blocked, and its name has been pruned: its ENSIP-25 link, `agent-context` and `agent-endpoint[mcp]` are cleared, and it is no longer enrolled. Its `addr` and last score stay.
- Every subname under `nametag.eth` (five on 5 December 2026, all in the parent's ENSv2 subregistry [0x5748…0a74](https://sepolia.etherscan.io/address/0x57486B9E080Ee761Dc667E6A479F4A70687b0a74)): the three fleet agents above, and `e2e-aeb15b35.nametag.eth` (agent 11559) and `e2e-d2605597.nametag.eth`, claimed through the live page's visitor path by our browser test. Each visitor who claims a name on the page adds one. The page names the fleet from the deployments file and every other agent by the name it enrolled with, so a name enrolled from outside `nametag.eth` would show too.
- Everything is in [deployments/sepolia.json](deployments/sepolia.json). The demo run is in [deployments/sepolia-demo.json](deployments/sepolia-demo.json).

## Stand-ins

These stand in for parts a testnet does not have. They are labelled on the page too (SPEC.md section 6):
- **ntUSD and ntETH** are test tokens we deployed, so that supply and liquidity cost nothing on Sepolia.
- **The pool's liquidity is ours**, one position seeded at deploy. The fees the page shows are that position's income.
- **`mover`** is a scripted bot that makes large price moves without a name. `sniper` knows its schedule and trades one block ahead of it, standing in for informed flow, which a testnet does not have on demand. The demo shows the hook catching flow that trades ahead of moves, not a live arbitrageur.
- **The demo fleet** (`steady`, `sniper`, `anon` and the clone `steady-2`) are our own agents under `nametag.eth`, so that each tier can be shown on demand. Their `agent-context` says "demo agent".
- **The page's no-wallet swaps** are sent by a fleet agent's account from the server, so a visitor with no Sepolia ETH still sees a real swap priced live.

Real, not stand-ins: the hook, the pool, the fees, the grades and the reverts on Sepolia; the ENSv2 names, records and permissions; the ERC-8004 entries; the keeper's writes; and every visitor action from a visitor's own wallet.

Test-only code, never deployed:
- `test/utils/NametagHookHarness.sol` is the hook plus a test-only `enroll` that sets enrollment state directly, skipping the ENS and ERC-8004 lookups. The unit tests and the simulation use it, so that pricing and grading run without ENS. The fork tests use the real `enroll`.
- `test/utils/LookupDoubles.sol` holds test doubles for the Universal Resolver, a resolver and the ERC-8004 registry. They exist only to starve a lookup of gas and to send a malformed answer, which the real contracts are too cheap or too well-behaved to show.
- `test/utils/Routers.sol` holds two test routers: one reports its caller through `msgSender()`, the other misbehaves to prove the re-entry lock.

## Limits

- Sepolia only, with test tokens. Nothing here touches mainnet.
- Agents swap through Uniswap's `PoolSwapTest` contract on Sepolia, which does not report its caller, so the hook names the swapper by `tx.origin`. Through the Universal Routers on its allowlist, it reads `msgSender()` instead.
- Gas, measured on a fork of Sepolia against a plain v4 pool (157k a swap): a swap with no name costs 13% to 29% more. A swap with a name tag costs about three times as much (470k to 492k), and a name's first trades about 3.8 times (593k), mostly writes to empty storage slots that queue the trade for grading. Grading costs about 54k a trade, and a grade that blocks its agent about 373k, paid by whoever swaps next. See docs/PROOF.md, "Gas per swap".
- Grading sees one pool only. Known gaps are written up in SPEC.md section 5.
- `enroll` trusts what the ENS Universal Resolver and the ERC-8004 registry return at that moment. Both sit behind upgradeable proxies that we do not control (SPEC.md section 5). `refresh` lets anyone unenroll a name whose links have since broken.
- Identity costs nothing on Sepolia. An agent that is blocked can come back under a new name, account and registry entry, which starts at 0.30%. In the simulation that cancels the hook's protection from informed flow.
- The simulation holds flow fixed: every pool gets the same trades, whatever its fee. In it, the Nametag pool's advantage over a static 0.30% pool is fee income from unnamed flow (the arbitrageur and the anonymous trader paying 1.00%). A flat 1.00% pool earns the LP more than the Nametag pool in every run, because the honest agents pay it 1.00%. Whether they would move to Nametag's lower fee is not simulated. See docs/PROOF.md, Numbers.
- The page's demo swaps and faucet spend from server wallets with hard caps in `server/src/runner.ts`:
  - Demo swaps: 6 per hour and 20 per day per IP, 150 per day in all.
  - Faucet: 1 claim per address and 3 per IP per day, 60 per day in all, with a small gas drip only for empty accounts.
  - Names: the visitor's wallet signs each claim. 1 per address per 30 days, 2 per IP and 30 in all per day, and our own labels are reserved.
  - Each wallet stops serving below a gas floor, and the page shows why.
- Every number on the page about the pool, the agents and their fees is read from Sepolia through the server's JSON API. Only the usage-limit counters are the server's own.
- The town's presence socket (`/ws`) relays two things: where each visitor stands, and an emote from a fixed list of six. It carries no names and no text, and none of it is on chain. Its limits, in `server/src/presence.ts`:
  - 4 connections per IP (an IPv6 /64), 12 per IPv6 /48, and 150 in all;
  - 80 messages per 5 seconds per connection;
  - 200 characters per message;
  - only pages from the site itself.
  - Moves and emotes go out in one message per 200 ms tick for the whole town, so a burst of steps costs the server one cell per visitor.
- Quest progress lives in the browser (localStorage). The proof is the transaction each quest links.

## Built here, and what is reused

The code in `src/`, `test/`, `script/`, `scripts/`, `agents/`, `ens/`, `keeper/`, `server/`, `web/`, `sim/` and `e2e/` was written during ETHGlobal Agentic Markets, except the files listed below. The first commit is from 3 December 2026 at 17:48 UTC, after hacking opened at 17:00 UTC. Everything reused is open source or our own generic tooling, used as published:

- **Solidity libraries**, as git submodules at the commits Uniswap's v4-template pins (no template files were copied):
  - OpenZeppelin [uniswap-hooks](https://github.com/OpenZeppelin/uniswap-hooks) v1.1.0 (`e59fe72`). `NametagHook` inherits its `BaseHook`. It also brings Uniswap v4-core, v4-periphery (including `HookMiner`, which mined the hook's address), Permit2 and OpenZeppelin Contracts.
  - [hookmate](https://github.com/akshatmittal/hookmate) (`33408fb`), for a local PoolManager in the tests and the simulation.
  - forge-std v1.10.0.
- **npm packages**, at the versions in `package.json`: viem, @ensdomains/ensjs, @modelcontextprotocol/sdk, zod, ws, React, Vite, Phaser 4.2.1 and Playwright.
- **Art and fonts:**
  - Kenney's Tiny Town and Tiny Dungeon tile sheets, CC0 ([licences](web/public/assets/kenney)). The town's five maps recolour them in code (ADR-0010).
  - Pixelify Sans, Archivo and Permanent Marker, through Fontsource, under the SIL Open Font License.
- **Our own hackathon kit, written before the event**, with no project code in it:
  - `scripts/check-secrets.mjs` and `scripts/lib/secret-shapes.mjs`, unchanged. They block a commit that contains a key.
  - The empty headings that SPEC.md and the files in `docs/` started from. Their content was written here.

How the build was directed: [docs/AGENT_RULES.md](docs/AGENT_RULES.md) holds the rules the coding agent worked under. The spec it built to is SPEC.md, the plan is docs/BUILD_PLAN.md, the decisions are in docs/decisions/, and docs/REVIEWS.md logs the review of every module.

## License

MIT, see [LICENSE](LICENSE).
