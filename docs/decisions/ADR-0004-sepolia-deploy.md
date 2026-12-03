# ADR-0004: How the pool is deployed on Sepolia
Status: accepted · Date: 2026-12-04 01:45 IST · Decided by: the agent on autopilot, under the founder's standing approval of 2026-12-04
Source: docs/BUILD_PLAN.md module 3; SPEC.md sections 3, 4 and 6; docs/notes/v4-deploy.md; a dry run on a local fork of Sepolia

## Decision
- **One script, `script/Deploy.s.sol`**, deploys everything in order:
  1. the two test tokens
  2. the hook, at an address mined with `HookMiner` against the CREATE2 deployer proxy
  3. the pool, initialised through the PositionManager
  4. the project's full-range LP position, in the same multicall

  It reads every external address from `deployments/sepolia.json` and writes the results back under `.nametag.pool`. It refuses to run twice, and refuses a key that does not own the parent name.
- **Starting price 1 ntETH = 2,000 ntUSD; tick spacing 60.** The seeded position holds about 2,000,000 ntUSD and 1,000 ntETH, full range. A move of about 1% then costs roughly 10,000 ntUSD of flow: easy for `mover`, much larger than a fleet agent's trade.
- **`minAmount0` is 1 ntUSD (`1e6`, 6 decimals),** because ntUSD sorts first, so it is token0. This follows SPEC section 4, "about 1 USD of token0". The module 2 handoff had suggested `1e3`, which scales the tests' `1e15` but is 0.001 USD; SPEC wins.
- **Parameters are SPEC section 4's starting values.** The module 5 simulation has not run yet. If it tunes them, the hook is redeployed: the parameters are immutable.
- **The router allowlist holds the three Sepolia Universal Routers** in docs/FACTS.md. Each answers `msgSender()` on chain. Fleet agents swap through PoolSwapTest, which is not on the list, so their submitter is `tx.origin` (SPEC section 4).
- **Source is verified on both Etherscan and Sourcify** (`forge script … --verify`). Sourcify reports `match` for all three contracts, not `exact_match`, because the build sets `bytecode_hash = "none"`, so there is no metadata hash to compare.

## Why
- Writing addresses back from the script keeps invariant 2: nothing hardcodes an address.
- The dry run on a local fork, with real receipts, caught two things before any Sepolia gas was spent:
  - Sepolia's current gas schedule charges about three times what Foundry's `cancun` EVM does for state writes. A fresh `approve` costs 129k there (`cast estimate` on Sepolia; 128k on the fork), against roughly 46k under `cancun`. The hook's deploy costs 30.1M.
  - Sepolia still accepts it. Its block gas limit is about 200M, and recent blocks carry 80M-gas transactions.

  The same dry run enrolled `steady` on the fresh hook (1.22M gas), refreshed it (221k, still enrolled), and swapped at ANON (fee 10,000) and PROBATION (fee 3,000).

## Consequences
- The gas figures in docs/PROOF.md measured in Foundry are lower than on Sepolia. The Sepolia receipts are the ones to quote.
- `refresh`'s four lookups cost 221k together on Sepolia, well under one 400k lookup budget, so the module 2 bounds hold on the live gas schedule.
- A broadcast that loses its RPC connection is resumed with `--resume`, only after checking on chain which transactions landed. On 2026-12-04 the first run lost DNS after the two token deploys, and the resume sent the rest at the next nonces.
