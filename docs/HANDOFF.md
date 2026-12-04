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

## module-2 (2026-12-04)
- Exists:
  - `src/NametagHook.sol`: public `enroll(dnsName, account, agentId)`, which only `account` itself may call, and `refresh(node)`, which needs `REFRESH_MIN_GAS` (2M) left and uses about 300k. They check the name through the ENS Universal Resolver proxy and the agent through the ERC-8004 registry, as bounded static calls. Each gets exactly 400k gas, and the hook copies at most 1,024 bytes of the answer.
  - `src/libraries/DnsName.sol`.
  - `ens/`, in TypeScript: `npm run ens:setup [label]` (idempotent), `npm run test:ts`, `npm run typecheck`.
- Live on Sepolia:
  - `nametag.eth`: the founder's choice, owned by the deployer.
  - One PermissionedResolver and a UserRegistry subregistry.
  - `steady.nametag.eth` → account 0xb836…3583, ERC-8004 agent 11532.
  - All addresses are in `deployments/sepolia.json`.
- Tests:
  - `forge test --no-match-path 'test/fork/*'`: 116 local.
  - `forge test --match-path 'test/fork/*'`: 17 fork. They fork the latest block, because public RPCs serve only about 128 blocks of state.
  - Enroll costs about 435k gas.
- **Modules 3 and 4: never put the deployer key on the server.** Fleet keys are derived from it (`ens/src/keys.ts`), and it owns `nametag.eth` and every resolver role. The server's env file gets only the fleet keys and a separate keeper key.
  - Provision clones (`steady-2`, …) ahead with `npm run ens:setup steady-2`. Activating a clone is then server-side only: the runner calls `enroll` from the clone's own account, since only the account can enroll itself. SPEC section 3 has this.
  - Grant the keeper's key only the `nametag.score` setter (`grantSetterRoles`, docs/notes/ens-agents.md), plus whatever pruning a subname needs. Check those roles on a fork first.
- Module 3:
  - Set `minAmount0` per token0's decimals in the deploy Params. 1e15 assumes 18 decimals; if token0 is 6-decimal ntUSD, use about 1e3.
  - Add `pool` and `hook` to each agent's `agent-context`, and set `payment-preference` once ntUSD exists.
  - Each agent calls `enroll` from its own account.
  - The keeper calls `refresh` with a gas limit of about 2.1M.
- Deploy notes: docs/notes/v4-deploy.md. The PositionManager at the pinned periphery takes 2 arguments in `initializePool`. Agents swap through PoolSwapTest, where the identity is `tx.origin`.
- Open:
  - `scripts/check-proof.mjs` does not exist yet.
  - Whether the ENS app lists the subname is unchecked.

## module-3 (2026-12-04)
- Live on Sepolia (all addresses in `deployments/sepolia.json`, every tx in docs/PROOF.md): hook `0x6c41…E0C0`, ntUSD (token0, 6 decimals) and ntETH (18), pool `0x58c8…62d1` with the seeded full-range position, `minAmount0` 1 ntUSD. Fleet: `steady` (7/7), `sniper` (blocked at −6/2, pruned), `mover` and `anon` (no names), keeper `0xd817…0A6` with the three setter roles.
- Run order: `forge script … --broadcast` (refuses a second run), `npm run check:deployments`, `npm run ens:setup <labels>`, `npm run fleet:fund`, `npm run keeper`, `npm run agents:demo`. Each takes a pid lock per key in `.state/locks/`.
- Sepolia gas runs about 3× Foundry's cancun numbers for state writes. Every estimate goes through `withMargin` (+20% + 600k), because a node estimates on top of the latest block, where the block-open snapshot may already exist.
- Read records through the Universal Resolver (`ens/src/records.ts`): the PermissionedResolver reverts on direct `text()`. A failed read throws; it never reads as empty.
- Every transaction a wallet client from `ens/src/env.ts` prepares is capped at 2 gwei per gas (`capFees`). Keys are locked per process (`ens/src/lock.ts`); a keeper item that fails five times waits in `keeper/.state/dropped.json` for the next start. Rehearse the deploy only on an anvil fork with `--chain-id 31337`.
- **Module 4:**
  - The keeper and runner run only on the server, with `NAMETAG_KEY_<LABEL>` keys and never the deployer key. The keeper resumes from `keeper/.state/cursor.json`, or from the pool's deploy block.
  - Build the fleet regrowth (SPEC section 3, DEMO 1:50–2:25): provision `steady-2` ahead with `npm run ens:setup steady-2` from the Mac; on `AgentBlocked`, the runner enrolls it from its own account. The keeper's ENSIP-25 setter grant must cover the clone's key; `ens:setup` grants it.
  - A blocked agent can still swap anonymously at 1.00%. Show it as a limit, not a bug.
- Open: whether the fork-rehearsal broadcast file `run-1796327959904.json` is removed (founder's yes asked); `scripts/check-proof.mjs` (module 5); whether the ENS app lists the subnames.

## module-4 (2026-12-04)
- Live: https://nametag.hacklabs.in. The page, its JSON API and `/mcp` run as one Node process, with the keeper as a second, both from `origin/main`. Redeploy after pushing with the deploy script on the server (local notes only, not in this repo). Hosting details stay out of tracked files.
- **One writer per key.** The server holds the `steady`, `anon`, `steady-2`, faucet and keeper keys. While it runs, never start the keeper, `agents:demo` or a local server with keys (`NAMETAG_LOCAL=1`) on the Mac: two writers with one key break the nonce sequence. A keyless local run (`npm run web:build`, `npm run server`) is safe.
- Exists:
  - `server/`: reads and the indexer (`reads.ts`, `feed.ts`), `/mcp` (`get_agent`, `quote_fee`), one queue per key (`jobs.ts`), persisted limits (`limits.ts`, 31 days), demo swaps, the faucet, visitor names (`claim.ts`, ADR-0006) and the regrowth (`regrow.ts`).
  - `web/`: the page (Vite, React). `e2e/`: the Playwright visitor path (`NAMETAG_URL=https://nametag.hacklabs.in npm run test:e2e`; it spends a little faucet ETH and one name claim per run).
  - `ens/src/visitor.ts`: the roles, salt and claim message the page, server and keeper share.
- Live state: `steady` TRUSTED; `sniper` blocked and pruned; `steady-2` (agent 11557) enrolled by the server and trading 50 ntUSD every 30 minutes; visitor names `e2e-aeb15b35` (agent 11559) and `e2e-d2605597` from the browser test.
- Tests: 116 local Solidity, 23 fork (`VisitorClaimFork` adds 6), 77 TypeScript, typecheck clean, 2 Playwright (live).
- Gas: live Sepolia costs run 2–8x the Foundry fork numbers (FACTS). Always estimate, and cap.
- **Module 5:**
  - `scripts/check-proof.mjs` (named in PROOF) and line-anchored README permalinks.
  - The LP simulation and its one measured number (the midpoint rerun's top action for the Uniswap depth).
  - If cheap: prune fully, by also clearing `agent-endpoint[mcp]` on a blocked fleet name. That needs a deployer setter grant for that key, from the Mac via `ens:setup`, plus the keeper's prune list.
- Open:
  - whether the fork-rehearsal broadcast file is removed (the founder's yes was asked; still pending)
  - the showcase scan (Sat Dec 5, founder)
  - whether to let visitors add liquidity, so the LPs are a third party too (scope, founder)

## module-5 (2026-12-04)
- Exists:
  - The LP simulation (ADR-0007, settings fixed before its first run). `test/sim/SimEngine.sol` runs one seeded flow through three pools on one local PoolManager: a static 0.30% pool, `nametag` and `nametag-rotate`, with the live hook's code and parameters. `script/Simulate.s.sol` runs 20 seeds × 2 settings into `sim/results.jsonl`. `scripts/sim-report.mjs` writes `sim/lp-net.svg` and the blocks between the markers in PROOF and the README. `npm run sim` does both. Never edit those blocks by hand.
  - `scripts/check-proof.mjs` (no keys). It checks every PROOF transaction's receipt status, the contracts' code, the live hook's parameters and liquidity against the simulation's, the generated blocks, the README permalinks and that `sniper` is still blocked. `--rerun` re-runs the simulation and compares byte for byte.
  - Full prune: the keeper also clears `agent-endpoint[mcp]` (`PRUNED_KEYS` in `ens/src/keeper-keys.ts`). `npm run ens:setup -- --keeper` grants a new setter key on its own. The full setup refuses a blocked name, so it never rewrites a pruned one. `sniper` is fully pruned on Sepolia (PROOF).
  - README permalinks, all at 9de49e6.
- Result (script output, PROOF "The LP simulation"), with ±2% news:
  - LP net a run: static −3,203 ntUSD, Nametag −1,084.
  - The gain is fee income: the arbitrageur and the anonymous trader pay 1.00%, and markout loss is about the same in both pools.
  - On the named flow alone the LP earns less in the Nametag pool.
  - With ±1% news: static 292, Nametag 803.
  - False-toxic rate: 1.6% with ±2% news, 0.9% with ±1%. No honest agent was blocked.
  - State it this way, not as "the hook cuts LP losses".
- Tests: 121 local Solidity (5 in `test/sim`), 23 fork, 77 TypeScript, typecheck clean. `node scripts/check-proof.mjs`: all pass.
- **Module 6:**
  - README Quickstart from a clean clone.
  - The demo script and video (docs/DEMO.md); the measured number is the simulation's headline.
  - The submission, after the submit gate.
- Open:
  - the rehearsal-file delete and the visitor "add liquidity" step (founder questions, still unanswered)
  - the showcase scan (Sat Dec 5, founder)

## module-6 (2026-12-04)
- Exists:
  - The flat 1.00% pool in the simulation: pool 3, `flat-1pct`, with no hook. ADR-0007's addendum fixed its settings before it ran, and says it was added after the fixed-flow result. It uses the same 40 seeded runs; pools 0–2 are unchanged.
  - The README opens with a one-minute pitch and the measured trade-off. It then has the live link, and a Quickstart checked from a fresh public clone. It explains how the hook works, with permalinks at 9de49e6. The stand-ins and test-only code have their own section, followed by the limits.
  - FEEDBACK.md: seven points about v4, its template, the docs, PositionManager and Permit2, with the pinned versions. Two are marked as found while reading the source.
  - docs/DEMO.md: 3:46 in ten beats, every shot on the live page or Etherscan. The no-name swap lands by 0:24 and the refusal by 0:46. It has pre-roll checks and a fallback. SPEC section 7 matches it.
- Result, with flow held fixed (PROOF "The LP simulation"):
  - LP net a run with ±2% news: static −3,203 ntUSD, Nametag −1,084 and flat 1.00% 1,147. With ±1% news: 292, 803 and 3,108.
  - Nametag beat the static pool in 39 of 40 runs and lost to the flat pool in all 40. Almost all of the flat-pool gap is the honest agents' lower fees: they paid 88.1% (±2%) and 90.1% (±1%) less.
  - State it as a trade-off. If flow does not move, a flat 1.00% pool earns LPs more. Nametag bets that named, benign flow will choose the cheaper fee, and the simulation does not test that.
- Tests: 121 local Solidity, 77 TypeScript, typecheck clean; `node scripts/check-proof.mjs` 41 of 41. The fork suite was not re-run, since no contract changed.
- **Founder only, in order:**
  1. Record the video from docs/DEMO.md and upload it. The local recording guide has the clicks, the timings and the export check.
  2. Send FEEDBACK.md through Uniswap's developer feedback form.
  3. Fill in and submit the ETHGlobal form from the local submission draft. That includes the disclosure question the draft flags, and whether the planning files go public. One of them holds hosting details, so it can only go public as a redacted copy.
  4. Saturday Dec 5: the showcase scan.
- Open:
  - the rehearsal-file delete and the visitor "add liquidity" step (founder questions, still unanswered)
  - whether 0x0768…9fc8, which made one no-name swap at block 12265512, is the founder's wallet
