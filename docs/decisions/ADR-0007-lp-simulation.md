# ADR-0007: How the LP simulation is set up, fixed before its first run
Status: accepted (on autopilot) · Date: 2026-12-04 04:27 IST · Decided by: autopilot, within SPEC sections 5 and 7 and BUILD_PLAN module 5
Source: BUILD_PLAN module 5 ("the same flow through a static 0.30% pool and the Nametag pool"); SPEC section 5 ("The simulation assumes flow stays"); ADR-0001 (the simulation runs in Foundry against the hook's own code); ADR-0002 (module 5 measures the false-toxic rate)

## Decision
Everything below was written down before the simulation's first full run, so that no setting is chosen for the result it gives. The parameters are the live hook's. The run is not used to retune them in this module: a new parameter set means a new hook and pool (ADR-0004).

**Pools.** One local PoolManager holds three pools with the live pool's tokens (ntUSD token0 with 6 decimals, ntETH token1 with 18), start price (`sqrtPriceX96` from `deployments/sepolia.json`) and full-range liquidity (2,000,000 ntUSD and 1,000 ntETH, tick spacing 60):
- **static:** a plain v4 pool with a fixed 0.30% fee and no hook
- **nametag:** the Nametag hook with the live parameters; an agent that gets blocked keeps trading with no name
- **nametag-rotate:** the same hook; an agent that gets blocked comes back as a brand-new identity (new name, account and agentId), which starts at PROBATION (the Sybil case in SPEC section 5)

The hook is the deployed contract's code plus the test-only `enrollForTest`, which skips the ENS and ERC-8004 lookups (`test/utils/NametagHookHarness.sol`). Pricing, grading, allowances and blocks are the deployed code's.

**Flow.** One seed fixes a list of trade intents and a fair-price path, and every pool gets the same list.
- **Fair price.** It is exogenous. Each block it moves by a uniform step within ±0.07% (a standard deviation of about 0.04% a block, about 60% a year at 12-second blocks). With probability 1% a block, news moves it by a further ±2%, the size of the demo's `mover`. A second setting uses ±1% news.
- **Arbitrageur.** Anonymous and first in every block. It trades the pool's price to the nearest edge of its no-profit band, fair price ± its own fee, whenever the price is outside it. It pays 0.30% in the static pool and the anonymous 1.00% in the Nametag pools, so the Nametag pools' prices lag the fair price more.
- **Honest agents.** Three named agents, uninformed. Each one, each block, trades with probability 5%: a random side and a size drawn uniformly from 100 to 1,000 ntUSD.
- **Anonymous traders.** Uninformed and unnamed, with probability 5% a block, the same sizes. They keep trading at 1.00% in the Nametag pools: SPEC section 5's "flow stays" assumption, so their part of the result is an upper bound.
- **Informed agent.** One named agent that learns each piece of news one block early and trades 1,000 ntUSD in its direction. Once blocked, in **nametag** it trades with no name only while the news is larger than the 1.00% anonymous fee, and otherwise stops; in **nametag-rotate** it enrols a new identity and carries on.
- **Blocked honest agents.** In **nametag** they keep trading with no name; in **nametag-rotate** they come back as a new identity.
- **Keeper.** In the Nametag pools, `checkpoint()` every block while trades are queued, as the live keeper does.
- **Order.** The arbitrageur trades first; the other intents for the block trade in an order the seed shuffles.

**What is measured.** For every swap, the LP's result is what the pool received minus what it paid out, valued at the fair price 10 blocks later (the swap's markout), in ntUSD. Its fee comes from the pool's fee growth. Markout loss is fee minus net. Each is summed by flow: honest, informed, anonymous, arbitrageur. 20 seeds of 3,000 blocks (10 hours each) per setting; the report gives the mean and the lowest and highest seed.

**What PROOF shows, fixed now.** For each pool: LP net, in total and by flow, beside the static pool's. The fees the honest agents paid in each pool. The false-toxic rate: honest trades graded toxic out of honest trades graded. The share of the informed agent's trades graded toxic. How many honest agents were blocked. The numbers are written into PROOF.md by the report script from the run's output file, never by hand, and `node scripts/check-proof.mjs` checks that they match.

**Added after the first full run** (2026-12-04, no setting changed): the report also computes two readings from the same output, because the first run showed the named flow earning the LP less in the Nametag pool. One is how much of the total difference comes from the arbitrageur's and the anonymous trader's rows, and how far apart the LP's markout losses are. The other is how much more honest volume the Nametag pool would need for its named flow to earn the LP what the static pool earns. Both only re-read the numbers above; neither changes a setting or a run.

**Addendum: a flat 1.00% pool, added after the fixed-flow result** (2026-12-04, module 6, written and committed before this pool's first run). The first full run's text reasoned that a flat 1.00% pool would likely earn the LP at least as much as the Nametag pool, without measuring it. The review asked for a number. So a fourth pool runs on the same seeded runs:
- **flat-1pct:** a plain v4 pool with a fixed 1.00% fee and no hook. It has the same tokens, start price and full-range liquidity as the others, and its index comes after them, so the three existing pools' numbers must not change (the re-run checks this).
- **Flow:**
  - The same intents as every pool. The arbitrageur trades to the edge of its band there, fair price ± 1.00%.
  - The honest agents and the anonymous trader trade there unchanged, at 1.00%.
  - The informed agent trades in a pool with no hook only while the news is larger than that pool's fee. This is the same rule `nametag` already applies to a blocked informed agent facing the 1.00% anonymous fee. In the static 0.30% pool the rule always lets it trade, so that pool is unchanged. With ±1% news it never trades in the flat pool.
- **Nothing else changes:** no setting, no seed, no parameter. There is no routing or elasticity model: flow stays fixed. That favours the flat pool, where every named trade pays 1.00%, and PROOF says so beside the number.
- **Reported, from the output only:** the flat pool's LP net, in total and by flow, beside the others; the fees the honest agents paid there; and how the Nametag pool's LP net compares with it.

## Why
- **The same flow in each pool** is the comparison BUILD_PLAN asks for. Only the pool's pricing changes. The arbitrageur and the blocked agents react to the fee they face, as real ones would, and that difference is part of what is measured.
- **A fair price outside the pool** is what an LP's loss is measured against. Grading reads only the pool's own prices (SPEC section 5), so the simulation can show trades that make the LP lose but are never graded toxic.
- **The rotate pool** answers the obvious attack: an informed trader that is blocked buys a new name. On Sepolia a new identity costs nothing.
- **Settings fixed before the first run**, several seeds, and the lowest and highest seed reported keep the result from being picked for how it looks.

## Consequences
- New: `test/sim/SimEngine.sol` (the engine), `test/sim/Simulation.t.sol` (short-run checks, in the normal test run), `script/Simulate.s.sol` (the full run, which writes `sim/results.json`), `scripts/sim-report.mjs` (the chart and the PROOF block), `npm run sim` for both.
- `foundry.toml` lets scripts write to `./sim`.
- The result goes into PROOF.md's Numbers section, with these assumptions beside it.
