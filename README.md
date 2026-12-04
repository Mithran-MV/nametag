# Nametag

**A Uniswap v4 hook that prices each swap by who is swapping.** An AI agent names itself with its ENS name. The pool grades the agent's trades, and its fee follows its record. When an agent's trades keep hurting the pool's LPs, the hook refuses every swap under that name, on chain. The account can still trade without a name, at the stranger's 1.00%.

**Live:** [nametag.hacklabs.in](https://nametag.hacklabs.in) (Sepolia, no wallet needed) · **Proof:** every on-chain claim below links its Sepolia transaction, and [docs/PROOF.md](docs/PROOF.md) has the rest · **Uniswap feedback:** [FEEDBACK.md](FEEDBACK.md)

| Who swaps | Fee, paid to the pool's LPs |
|---|---|
| Anyone without a name | **1.00%** |
| An enrolled agent: an ENS name linked both ways to its ERC-8004 registry entry, enrolled from the agent's own account | **0.30%** |
| An enrolled agent with a good record, inside an allowance its clean volume earned | **0.05%** |
| A blocked agent, under its name | **reverts `AgentBlocked`** |

The hook grades each agent trade over the next five blocks. It counts a trade as toxic when the pool's price moved past the trade's price, in the trader's favour, by more than 0.30%: the move an informed trader profits from at the LPs' expense. Toxic trades cut the score. At the floor, the hook blocks the name, the account and the registry entry for good. A keeper copies the scores of names under `nametag.eth` into their ENS record, `nametag.score` (a visitor's name at most 12 times a day), so any app or agent can check a counterparty before trading with it. On Sepolia there is no informed flow on demand, so the demo stages it: `sniper` knows a scripted bot's price moves and trades one block ahead of them.

## Try it in two minutes, with no wallet

1. Open [nametag.hacklabs.in/classic](https://nametag.hacklabs.in/classic) and press **Swap with no name**. A demo agent sends a real Sepolia swap, the hook charges it 1.00% for the LPs, and the receipt links Etherscan. **Swap as steady.nametag.eth** sends a named agent's swap instead.
2. Scroll to **Turned away, on chain**. The page dry-runs the blocked agent `sniper`'s swap and shows the hook's `AgentBlocked` revert, checked live.
3. Open [sniper.nametag.eth](https://sepolia.app.ens.domains/sniper.nametag.eth) in the ENS app. It shows `nametag.score` `-6/2`, its address and its `payment-preference`, and nothing else: when the hook blocked it, the keeper cleared its ENSIP-25 link, `agent-context` and MCP endpoint.
4. For the same actions as a game, open [nametag.hacklabs.in](https://nametag.hacklabs.in), the front page: pick a character and walk in. The merchant at the trading cart sends the demo swap to the knight at the gate (the hook), and the lock-up runs `sniper`'s refusal.

With a browser wallet, open [/app](https://nametag.hacklabs.in/app). Claim free test tokens, swap with no name, then claim `<you>.nametag.eth` in the Name tag tab, enroll it and swap under it at 0.30%. Agents can ask the same questions over MCP at `https://nametag.hacklabs.in/mcp` (`get_agent`, `quote_fee`).

## What happened on Sepolia

| What | Transaction |
|---|---|
| A swap with no name paid 1.00% to the LPs | [0xe866babd…](https://sepolia.etherscan.io/tx/0xe866babd9c785010d5b36fcfb61b89aa42df86f0af50ec5b762842ab101bdf0b) |
| `steady.nametag.eth`, enrolled, paid 0.30% | [0xfeb46267…](https://sepolia.etherscan.io/tx/0xfeb4626799dd760ce8d224d55bf37d4930bcbbea5c9f9929a9766c456484bee4) |
| `steady`, with a good record, paid 0.05% | [0x57b675a2…](https://sepolia.etherscan.io/tx/0x57b675a253e09522aca0476543d7f5ab7dc1288fb8df3a7fb760f3c1540e8487) |
| `sniper` traded one block ahead of two price moves a scripted bot made (staged informed flow); both trades graded toxic, and the hook blocked it | [0xc0057726…](https://sepolia.etherscan.io/tx/0xc005772627cdf6fe310f454f38d2438fbc744837288baa632683c6c88d721d4e) (`AgentBlocked`) |
| `sniper` swapped under its name again, and the hook reverted it | [0x361afef5…](https://sepolia.etherscan.io/tx/0x361afef51c87f3ea04bb49e842b4114d50706de093a135f52518e1e28b7a9aa8) (status 0) |
| The keeper wrote `sniper`'s score, `-6/2`, into its ENS record | [0x38deb10d…](https://sepolia.etherscan.io/tx/0x38deb10d6fb1b929015170ba8b356f0eb9059e35dff6c9d7b57be96288f8e453) |
| The keeper cleared `sniper`'s ENSIP-25 link, then `refresh` unenrolled it | [0xdffe311b…](https://sepolia.etherscan.io/tx/0xdffe311b8ce1d416a3456026a2f097e3c99cf0878491a1307767611b7c43924c), [0x1396772f…](https://sepolia.etherscan.io/tx/0x1396772f7f33c5be99fb32d2093af79de3f897754cd5fe4b1fd2ee180e3920ae) |
| `steady.nametag.eth` created as a subname of `nametag.eth`, then its records set | [0xcc359a4f…](https://sepolia.etherscan.io/tx/0xcc359a4f4e0d5b8f3232c674409224e358874ef405edd538058d4004e41344ac), [0x0deac5f8…](https://sepolia.etherscan.io/tx/0x0deac5f870cb5a6f6bc2e0176db816505bc6d741e1283e452bb5ee6adf2e846f) |
| The clone `steady-2.nametag.eth` enrolled from its own account | [0x7c09cb71…](https://sepolia.etherscan.io/tx/0x7c09cb7152b420c2640313676402eacb7f87b6f07308dc184d2e1d71c4902770) |
| The visitor path, run by our browser test from a fresh wallet: it claimed `e2e-aeb15b35.nametag.eth`, enrolled it, and swapped under it at 0.30% | [0x212394f0…](https://sepolia.etherscan.io/tx/0x212394f085a86d6067b194f649c9e84d85e1d1a074bf81fb15081112f0de4d08), [0xcc90f56e…](https://sepolia.etherscan.io/tx/0xcc90f56edae34473382549e2fb5337a84d46fb538d7311d06524875c6157fb12) |

`node scripts/check-proof.mjs` checks against Sepolia, with no keys, that each of these transactions and the rest in PROOF.md has the status PROOF.md gives. For the tier swaps, the refusals and the prune it also checks the events and the records they left (41 checks).

## How it works

```mermaid
flowchart LR
  A["Agent swaps, its ENS name in hookData"] --> H{"NametagHook.beforeSwap"}
  H -- "blocked" --> R["revert AgentBlocked"]
  H -- "no name, or not the enrolled account" --> F1["fee 1.00%"]
  H -- "enrolled" --> F2["fee 0.30%"]
  H -- "good record, inside allowance" --> F3["fee 0.05%"]
  F1 --> LP["fee goes to the pool's LPs"]
  F2 --> LP
  F3 --> LP
  H --> G["grade earlier trades over 5 blocks"]
  G -- "score at the floor" --> B["block name, account and agentId"]
  G --> S["keeper writes nametag.score to ENS"]
  B --> K["keeper clears the name's agent link, context and endpoint"]
  K --> C["a clone enrolls from its own key"]
```

Every swap through the pool runs this. Where each step lives (permalinks to one commit):

| Step | Code |
|---|---|
| Who is swapping: the node in `hookData` counts only if the submitter is the enrolled account | [`_identify`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L368-L377) |
| The refusal, before any grading | [`AgentBlocked`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L317) in [`_beforeSwap`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L307-L333) |
| The fee: tier, then the fee the pool charges through `OVERRIDE_FEE_FLAG`, so it accrues to the LPs | [`_tierFor`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L382-L390), [`_feeOf`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L409-L413), [`OVERRIDE_FEE_FLAG`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L332) |
| The grade: execution price against block-open prices, then score, allowance and block | [`_markout`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L463-L475), [`_snapshot`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L536-L547), [`_applyGrade`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L479-L499), [`_block`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L502-L507) |
| Enrolment: checks the ENS name and the ERC-8004 entry both ways; `refresh` unenrolls a name whose links broke | [`enroll`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L559-L569), [`refresh`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/src/NametagHook.sol#L588-L597) |
| The keeper: copies scores into ENS, prunes a blocked fleet name | [`writeScore`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/keeper/src/keeper.ts#L163-L180), [`prune`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/keeper/src/keeper.ts#L182-L199) |
| Regrowth, and the cap that keeps the page's demo swaps from getting `steady` blocked | [`nextMove`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/server/src/regrow.ts#L33-L45), [`couldReachFloor`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/server/src/swaps.ts#L42-L45) |
| Visitor names: the visitor signs the claim; the server checks it and the caps before creating the name | [`claimName`](https://github.com/Mithran-MV/nametag/blob/9de49e66bd2a9012a28e8485ba9a8999f6261a99/server/src/runner.ts#L406-L491) |

The full protocol, data layouts and trust assumptions are in [SPEC.md](SPEC.md), and each design choice has a record in [docs/decisions/](docs/decisions/).

### Uniswap v4

- `NametagHook` inherits OpenZeppelin's `BaseHook` and sets three permissions: `beforeInitialize` binds it to its one pool (`WrongPool` otherwise), `beforeSwap` identifies the swapper, refuses or prices it, and `afterSwap` queues the trade's real amounts for grading.
- The pool is a dynamic-fee pool. `beforeSwap` returns the fee with `OVERRIDE_FEE_FLAG`, so the PoolManager charges it and the fee accrues to the LPs like any v4 LP fee.
- Grading needs no oracle. The first swap in each block records the block-open price, and a trade's markout compares its execution price with those prices over the next five blocks.
- Gas, on a fork of Sepolia: a plain v4 pool's swap costs 157k. A swap with no name costs 13% to 29% more. A swap under a name costs about three times as much (470k to 492k), and a name's first trades about 3.8 times (593k), mostly writes to empty storage slots that queue the trade for grading. [docs/PROOF.md, "Gas per swap"](docs/PROOF.md#gas-per-swap) has the breakdown.
- What slowed us down in v4 is in [FEEDBACK.md](FEEDBACK.md).

### ENS (ENSv2 on Sepolia) and ERC-8004

| What the name does | How |
|---|---|
| Names each agent | A subname of `nametag.eth` in the parent's ENSv2 subregistry. Visitors claim `<label>.nametag.eth` on the page |
| Proves the name and the agent belong together | ENSIP-25 `agent-registration[…]` on the name, and ERC-8004 `ens` metadata on the registry entry. `enroll` checks both directions, and that the name resolves to the account enrolling |
| Says what the agent is and how to reach it | ENSIP-26 `agent-context` (the pool and the hook) and `agent-endpoint[mcp]` (our MCP server) |
| Says how to pay it | ENSIP-31 `payment-preference`: ntUSD as an ERC-7930 address |
| Carries its record | `nametag.score` (score/graded), written by the keeper after each grade |
| Delegates edits to the keeper | Enhanced Access Control: on our resolver the keeper holds `setText` for four kinds of key (`nametag.score`, `agent-context`, `agent-endpoint[mcp]`, each fleet agent's ENSIP-25 key), and ENSv2 grants those per key across every name on the resolver. A visitor's name gets its own PermissionedResolver, where the visitor holds every role except upgrade; the page's setup grants the keeper `setText` there, which the visitor can revoke |
| Prunes and regrows the fleet | When the hook blocks a fleet agent, the keeper clears its ENSIP-25 link, `agent-context` and `agent-endpoint[mcp]`, and `refresh` unenrolls it. The server then enrolls a clone from the clone's own key |

The hook reads ENS at `enroll` and `refresh`, through the ENS Universal Resolver, never inside a swap. An agent gets a tier once `enroll` has checked that its name resolves to its account and links both ways to its ERC-8004 entry. The hook caches that, and `refresh` lets anyone unenroll a name whose links have since broken. That is why clearing `sniper`'s ENSIP-25 link unenrolled it.

These are all the subnames under `nametag.eth` today, five, in the subregistry [0x5748…0a74](https://sepolia.etherscan.io/address/0x57486B9E080Ee761Dc667E6A479F4A70687b0a74):

| Name | What it is | Now |
|---|---|---|
| [steady.nametag.eth](https://sepolia.app.ens.domains/steady.nametag.eth) | demo agent, ERC-8004 agent 11532 | enrolled |
| [steady-2.nametag.eth](https://sepolia.app.ens.domains/steady-2.nametag.eth) | the clone grown after `sniper`'s block, agent 11557 | enrolled, trades every 30 minutes |
| [sniper.nametag.eth](https://sepolia.app.ens.domains/sniper.nametag.eth) | demo agent that traded ahead of price moves, agent 11550 | blocked; its ENSIP-25 link, `agent-context` and endpoint cleared, so it keeps its `addr`, `payment-preference` and last score |
| [e2e-aeb15b35.nametag.eth](https://sepolia.app.ens.domains/e2e-aeb15b35.nametag.eth), [e2e-d2605597.nametag.eth](https://sepolia.app.ens.domains/e2e-d2605597.nametag.eth) | names our browser test claimed through the live page, each on its own resolver | enrolled |

Each name a visitor claims adds a row. The page names the fleet from [deployments/sepolia.json](deployments/sepolia.json) and every other agent by the name it enrolled with, so a name enrolled from outside `nametag.eth` would show too. Every number the page shows about the pool, the agents and their fees comes from Sepolia; only the usage-limit counters are the server's own.

## What the LP gets: the simulation

The same seeded order flow runs through three pools: a static 0.30% pool, the Nametag pool and a flat 1.00% pool. It holds honest agents, an anonymous trader, an informed agent that trades one block before price news, and an arbitrageur. The simulation runs in Foundry against the hook's own code (`npm run sim`, no keys). The text between the markers comes from the script's output.

<!-- sim:headline:start: written by scripts/sim-report.mjs from sim/results.jsonl; do not edit by hand -->

20 runs in each of two settings, 3,000 blocks a run, with the live hook's parameters:

| LP's net result per run, mean, ntUSD | Static 0.30% pool | Nametag pool | Flat 1.00% pool |
|---|---|---|---|
| ±2% news | −3,203 | −1,084 | 1,147 |
| ±1% news | 292 | 803 | 3,108 |

- Nametag's LP beat the static pool's in 39 of 40 runs (20 of 20 with ±2% news and 19 of 20 with ±1% news), by 2,119 and 510 ntUSD a run on average. The gain comes from charging unnamed flow 1.00% instead of 0.30%: with ±2% news, the arbitrageur's and the anonymous trader's rows add 2,378 ntUSD a run, and the named flow's row −258.
- A flat 1.00% pool's LP beat Nametag's in 40 of 40 runs, because enrolled agents pay Nametag 0.30% or 0.05%. Nametag bets that those agents would choose the cheaper pool. The simulation holds flow fixed, so it does not test that bet.
- Grading blocked the informed agent in 20 of 20 runs with ±2% news and 12 of 20 runs with ±1% news, and graded 65.1% and 26.1% of its named trades toxic. 1.6% and 0.9% of honest trades graded toxic, and no honest agent was blocked. An informed agent that comes back under a new identity each time cancels that protection: with ±2% news the LP lost 478 ntUSD a run to it, against 479 in the static pool.

![LP net by flow, ±2% news](sim/lp-net.svg)

The chart shows the ±2% setting. The method, the per-flow tables for both settings and what the simulation leaves out are in [docs/PROOF.md](docs/PROOF.md#the-lp-simulation).

<!-- sim:headline:end -->

## Run it yourself

You need [Foundry](https://getfoundry.sh) (tested with forge 1.9.0), Node 22.12 or later, and git. Nothing below needs a key.

```bash
git clone --recurse-submodules https://github.com/Mithran-MV/nametag.git
cd nametag
forge test --no-match-path 'test/fork/*'   # the hook, against a local v4 PoolManager
forge test --match-path 'test/fork/*'      # enroll and refresh against the real Sepolia names (network)
npm ci && npm run test:ts && npm run typecheck
node scripts/check-proof.mjs               # every PROOF.md claim against Sepolia
```

<details>
<summary>More: the local server, the simulation, gas, the browser test, deploying your own</summary>

- **The page, locally:** `npm run web:build && npm run server` (http://127.0.0.1:3310). Reads, the feed, name lookups and `/mcp` work. The demo swaps and the faucet show as not set up, because only the hosted server holds those wallets.
- **The simulation:** `node scripts/check-proof.mjs --rerun` re-runs it, about ten minutes, and compares the output byte for byte with the committed results.
- **Gas:** `npm run gas` forks Sepolia with anvil and compares a swap with a plain 0.30% pool, about four minutes.
- **The browser test:** `npm run test:e2e` walks the visitor path against the live page with real Sepolia transactions: a demo swap with no wallet, then an injected wallet that claims tokens, swaps, claims an `e2e-…` name, links and enrolls it, and swaps under it. Set `NAMETAG_URL=http://127.0.0.1:3310` for a local server. It needs Chrome.
- **Fork tests:** they use `RPC_URL` if set, else the public RPC in `deployments/sepolia.json`, and fork the latest block. Set `FORK_BLOCK` with an archive endpoint to replay a fixed one. Foundry can print the RPC URL in an error, so share output only from an endpoint without a key in it.
- **How this deployment was made.** You need none of it to check anything. Each step writes to Sepolia from a funded key in `.env` (copy `.env.example`): `DEPLOYER_PRIVATE_KEY`, `RPC_URL`, and `ETHERSCAN_API_KEY` for `--verify`. The steps read and write `deployments/sepolia.json`. `Deploy.s.sol` refuses unless the key is the parent owner recorded there (`.nametag.parent.owner`), and refuses once a pool is recorded, so against the committed file it stops: a fresh deployment starts from a copy with your own address as the parent owner and no `nametag.pool`. `ens:setup`, `fleet:fund` and `agents:demo` refuse to start while their account has a transaction pending, and the keeper sends nothing new while one of its own is unconfirmed:

  ```bash
  forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --slow --verify   # tokens, mined hook, pool, seeded LP
  npm run check:deployments         # every address has code, the pool is initialized
  npm run ens:setup steady sniper   # parent name, subnames, ERC-8004 entries, records, keeper roles (idempotent)
  npm run ens:setup -- --keeper     # only the keeper's setter roles, for a key added later
  npm run fleet:fund                # gas and test tokens for the fleet
  npm run keeper                    # leave running: checkpoints, grades, score records, prunes
  npm run agents:demo               # a swap at each tier, a block, a refused swap
  ```

  Fleet and keeper keys derive from the deployer key (`ens/src/keys.ts`), or come from `NAMETAG_KEY_<LABEL>`. The hosted server holds only those keys and refuses to start if it sees the deployer key. Each agent has per-swap, daily-count and daily-notional caps in `agents/src/caps.ts`.
- **What the Solidity tests cover:** `PoolBinding`, `Snapshots`, `Pricing` and `Tiers` (who is swapping, the fee tiers, LP fees), `Grading`, `Blocking` (`AgentBlocked`, `PreviouslyBlocked`, `NotTheAccount`, the swap that blocks its own agent), `Lock`, `DnsName`, `RefreshLookups`, `Gas`, `sim/Simulation`, and under `test/fork/` the real `enroll` and `refresh` on Sepolia.

</details>

## Deployed on Sepolia

| | Address |
|---|---|
| `NametagHook` (source verified) | [0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0](https://sepolia.etherscan.io/address/0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0#code) |
| Its pool, in Uniswap's Sepolia PoolManager [0xE03A…3543](https://sepolia.etherscan.io/address/0xE03A1074c86CFeDd5C142C4F04F1a1536e203543) | pool id `0x58c81bf9a8fe586f0835c8e03781d35dd618817ab6d78e016c91ce8b5c2f62d1`; ntUSD/ntETH, dynamic fee (`0x800000`), tick spacing 60 |
| `nametag.eth`, through the ENSv2 ETHRegistrar [0xf633…a3d3](https://sepolia.etherscan.io/address/0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3) | its subregistry [0x5748…0a74](https://sepolia.etherscan.io/address/0x57486B9E080Ee761Dc667E6A479F4A70687b0a74), the fleet's resolver [0xb207…c3a1](https://sepolia.etherscan.io/address/0xb20788C03A0A07cA4c7dFB831a4ff3602D0bC3a1) |
| ENS Universal Resolver, ERC-8004 Identity Registry | [0xeEeE…EeEe](https://sepolia.etherscan.io/address/0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe), [0x8004…BD9e](https://sepolia.etherscan.io/address/0x8004A818BFB912233c491871b3d84c89A494BD9e) |
| Everything else: test tokens, resolvers, the registry entries | [docs/PROOF.md](docs/PROOF.md#deployed) and [deployments/sepolia.json](deployments/sepolia.json) |

## Stand-ins and limits

Stand-ins for what a testnet lacks, labelled on the page too:
- **ntUSD and ntETH** are our test tokens, and **the pool's liquidity is ours**, one position seeded at deploy. The fees the page shows are that position's income.
- **`mover`** is a scripted bot that makes large price moves with no name, and `sniper` trades one block ahead of it. It stands in for informed flow, which a testnet does not have on demand.
- **The demo fleet** (`steady`, `sniper`, `anon`, `steady-2`) are our own agents, and the page's no-wallet swaps come from a fleet account on the server. The two `e2e-…` names are our browser test's.

Real: the hook, the pool, the fees, the grades and the reverts on Sepolia; the ENSv2 names, records and permissions; the ERC-8004 entries; the keeper's writes; and everything a visitor does from their own wallet.

Limits:
- Sepolia only. Nothing touches mainnet.
- Agents swap through Uniswap's `PoolSwapTest` on Sepolia, which does not report its caller, so the hook names the swapper by `tx.origin`. For routers on its allowlist the hook reads `msgSender()` instead; unit tests cover that path with a test router, and no proof swap used a Universal Router.
- A name costs nothing on Sepolia. A blocked agent can come back under a new name, account and registry entry, starting at 0.30%. In the simulation that cancels the protection from informed flow.
- `enroll` trusts what the ENS Universal Resolver and the ERC-8004 registry return at that moment; both are upgradeable proxies we do not control. Grading sees one pool only. A leaked keeper key could rewrite the keeper's text keys on any fleet name, and clearing an agent's ENSIP-25 link would let anyone unenroll it; it could not change a score or a block in the hook. SPEC.md section 5 lists the known gaps.

<details>
<summary>The page's caps, the presence socket, and test-only code</summary>

- Demo swaps: 6 per hour and 20 per day per IP, 150 per day in all. Faucet: 1 claim per address and 3 per IP per day, 60 in all, with a small gas drip only for empty accounts. Names: the visitor's wallet signs each claim; 1 per address per 30 days, 2 per IP and 30 in all per day, and our own labels are reserved. Each server wallet stops below a gas floor, and the page says why. All in `server/src/runner.ts`.
- The town's presence socket (`/ws`) relays where each visitor stands and one of six fixed emotes. It carries no names or text, and none of it is on chain. Limits are in `server/src/presence.ts`.
- Quest progress lives in the browser. The proof is the transaction each quest links.
- Test-only code, never deployed: `test/utils/NametagHookHarness.sol` (an `enroll` that skips the ENS and ERC-8004 lookups, for unit tests and the simulation; the fork tests use the real one), `test/utils/LookupDoubles.sol` (lookup doubles that starve gas or answer malformed), `test/utils/Routers.sol` (two test routers).

</details>

## Built during ETHGlobal Agentic Markets

Everything in `src/`, `test/`, `script/`, `scripts/`, `agents/`, `ens/`, `keeper/`, `server/`, `web/`, `sim/` and `e2e/` was written during the event, after hacking opened on 3 December 2026 at 17:00 UTC; the first commit is from 17:48 UTC. Reused, as published:
- Solidity, as git submodules at the commits Uniswap's v4-template pins: OpenZeppelin [uniswap-hooks](https://github.com/OpenZeppelin/uniswap-hooks) v1.1.0 (with v4-core, v4-periphery, `HookMiner`, Permit2 and OpenZeppelin Contracts), [hookmate](https://github.com/akshatmittal/hookmate) and forge-std v1.10.0. Versions are in [docs/FACTS.md](docs/FACTS.md).
- npm, at the versions in `package.json`: viem, @ensdomains/ensjs, @modelcontextprotocol/sdk, zod, ws, React, Vite, Phaser 4.2.1 and Playwright.
- Art: Kenney's Tiny Town and Tiny Dungeon tiles, CC0 ([licences](web/public/assets/kenney)), recoloured in code for the five maps. Fonts: Pixelify Sans, Archivo and Permanent Marker, SIL Open Font License.
- Our own kit from before the event, with no project code: `scripts/check-secrets.mjs` with `scripts/lib/secret-shapes.mjs`, and the empty headings SPEC.md and `docs/` started from.

How the build was directed: [docs/AGENT_RULES.md](docs/AGENT_RULES.md) holds the rules the coding agent worked under. It built to [SPEC.md](SPEC.md), following [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md), and [docs/REVIEWS.md](docs/REVIEWS.md) logs the review of every module.

## License

MIT, see [LICENSE](LICENSE).
