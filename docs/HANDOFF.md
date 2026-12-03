# Handoff

Append at most 10 lines per module: what exists, key paths, public interfaces, measured numbers, open issues, next module.

## module-0 (2026-12-03)
- Exists: SPEC.md v0.3 (reviewed, see docs/REVIEWS.md), ADR-0001 (Solidity and Foundry for contracts, TypeScript off-chain), docs/FACTS.md (40 verified, 1 open), docs/notes/, docs/BUILD_PLAN.md, docs/DEMO.md, the secret and public-repo guards. No contract or app code.
- Module 1 reads: SPEC §1 (loop), §2 (the refusal table, which becomes the must-revert tests), §3 "Contracts", §4 (who is swapping, storage, markout rule, tiers, starting parameters).
- Toolchain: start from uniswapfoundation/v4-template with the submodule commits and settings pinned in docs/FACTS.md (solc 0.8.30, cancun, forge-std `8bbcf6e`, uniswap-hooks `e59fe72`, hookmate `33408fb`; local forge 1.9.0). Fee flags and hook flag bits are in docs/FACTS.md too.
- Tests run against a local PoolManager. PoolSwapTest has no `msgSender()`, so the submitter is `tx.origin`: set it with `vm.prank(sender, origin)`.
- Enrollment in module 1: suggested, a test-only harness that inherits the hook and sets enrollment state directly. The real `enroll` checks (ENS, ERC-8004) arrive in module 2 with fork tests. The harness never ships.
- Callback rules: no external calls in `beforeSwap` or `afterSwap` except the `msgSender()` view on the immutable router allowlist; `grade` and `refresh` revert `Locked()` inside a swap (docs/notes/uniswap-v4-hook.md §5).
- Done when: the module 1 row in docs/BUILD_PLAN.md passes. Then small `module-1:` commits, pushed; a fresh-context review logged in docs/REVIEWS.md; this file appended.
- Open, not needed by module 1: which Sepolia Universal Router is current (module 3; three candidates in docs/FACTS.md) and the parent `.eth` name (module 2).
- Needed before module 3: a Sepolia deployer key in `.env`, funded from a no-cost faucet, and a free-tier explorer API key. Zero spend: stop and ask if any step needs money or a card.

## module-1 (2026-12-04)
- Exists: `src/NametagHook.sol` (single-pool hook: block-open snapshots, submitter-bound identity, tiers via `OVERRIDE_FEE_FLAG`, markout grading, allowance and clawback, permanent blocks, transient lock) and `src/TestToken.sol` (faucet ERC20, 24 h cooldown). 96 Foundry tests in `test/`, run with `forge test`; gas with `forge test --match-contract GasTest -vv`.
- Interfaces: constructor `(manager, currency0, currency1, tickSpacing, routers[], Params)`; public `checkpoint()`, `grade(max)`; views `params()`, `agentOf(node)`, `quote(node, amount0)`, `snapshotAt(i)`, `pendingCount()`, `nodeOf`, `nodeToIdx`, `blockedNode/Account/AgentId`. Errors: `NametagErrors.AgentBlocked(node)`, `WrongPool`, `Locked`, `PreviouslyBlocked`, `TradesPending`, `NameNotResolved`, `InvalidParams`.
- Enrolment is internal (`_enroll`, `_unenroll`), exposed only by `test/utils/NametagHookHarness.sol`, which never ships. It already does score inheritance and `TradesPending` (ADR-0002).
- Gas over a plain 0.30% pool: +42.7k anon first in block, +16.1k anon same block, +127.7k identity swap, +139.6k swap grading 3 trades.
- Module 2 (`enroll`, `refresh`): take the lock; re-check the three blocks after the ENS and ERC-8004 calls; never let a third party move an account off its current node (refuse unless the caller is that account); add the resolver, registry and `registryInterop` constructor args; set `minAmount0` per token0 decimals.
- Module 3 (deploy): anyone can front-run `initialize` with a bad price, so the seed script reads `slot0` and sets slippage; PoolManager comes from hookmate's canonical artifact (v4-core's pragma is 0.8.26).
- Module 4 (keeper): mirror the score after `Enrolled` as well as `Graded`, since an enrolment can lower a score; call `grade(pendingCount())` whenever `pendingCount() > K`, or a burst of trades can make entries expire.
- Open: `scripts/check-proof.mjs`, named in PROOF.md, does not exist yet.
