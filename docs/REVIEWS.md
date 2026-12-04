# Review log

Every finished module gets an independent, fresh-context review of its diff against SPEC.md. Findings tagged CRITICAL / MAJOR were fixed before moving on; the rest are listed with the reason.

On 4 Dec 2026 three large web commits (the new stylesheet, the app at /app, and the town as the front door) were split into smaller commits. Each piece keeps the original commit's time and says in its body which commit it is part of. The hashes in this log were updated to match.

## Template

### module-N: <name>
- Commits reviewed: `<hash>`..`<hash>`
- Findings: [CRITICAL] … / [MAJOR] … / [MINOR] …
- Fixed in: `<hash>`
- Not fixed, and why:
- Rule check: (table)

## Log

### module-0: SPEC.md v0.1 → v0.2 (2026-12-03)
- Reviewed: the SPEC v0.1 draft, before the first commit. Fresh-context hostile review against SPEC.md and the project rules. Result: 4 critical, 6 major, 4 minor.
- Findings:
  - [CRITICAL] Anyone could start a pool with the hook and farm a clean record against their own junk-token liquidity. Fixed: the hook is bound to one pool (`beforeInitialize` checks the pair), `WrongPool()` otherwise.
  - [CRITICAL] Grading read the live price at any moment, so a grade could be faked or forced inside one transaction. Fixed: grading uses only block-open prices recorded by the first swap in each block, over a `W`-block window.
  - [CRITICAL] A copied signed intent let anyone submit an agent's trade at a bad moment and pin the toxic grade on it. Fixed: signed intents removed; the identity applies only when the submitting account (allowlisted router's `msgSender()`, else `tx.origin`) is the enrolled account.
  - [CRITICAL] A block could be undone by the revert of the swap that caused it, or cleared by re-enrolling. Fixed: `blocked` is checked before grading; a swap whose own grading blocks the swapper is priced `ANON`, not reverted; blocks are kept by node, account and agentId and never cleared (`PreviouslyBlocked()`).
  - [MAJOR] Notional in "token0 units" was undefined for oneForZero and exact-output swaps. Fixed: the queue stores the actual `delta` amounts from `afterSwap`.
  - [MAJOR] The low-fee cap was never used up and ignored ungraded trades. Fixed: an allowance that counts pending notional, is clawed back on toxic grades, and `scoreMax = GOOD + PENALTY − 1`.
  - [MAJOR] Marking out against the post-swap price graded pure arbitrage as clean. Fixed: markout against the execution price.
  - [MAJOR] An external signature check inside the swap callback allowed nested swaps. Fixed: signatures removed; the only external call left in the swap callbacks is a `msgSender()` view on an immutable router allowlist; `grade` and `refresh` revert `Locked()` inside a swap.
  - [MAJOR] The partner deliverables (feedback file, README links to contract lines) were missing, and the visitor path assumed visitors already own a linked ENSv2 name. Fixed: both added to SPEC section 3; visitors can claim a subname.
  - [MAJOR] Regrowing a blocked agent with the same strategy demonstrated the Sybil escape. Fixed: the fleet regrows from its best-graded agent.
  - [MINOR] θ arithmetic truncated. Fixed. Queue entries used 3 slots. Fixed: packed into 2. A research note broke the public-repo wording rule. Fixed before the first commit. The simulation ignored flow leaving because of the 1.00% fee. Not modelled: stated as a limit in SPEC section 5.
- Fixed in: `2dc6019` (SPEC v0.2 is the first committed version).
- Not fixed, and why: the identity-rotation gap (a fresh name pays 0.30%, never 0.05%), the one-pool `W`-block markout horizon and the `tx.origin` fallback are design limits, written up in SPEC section 5.
- Scope cut on the reviewer's advice: swap-intent builder, reputation feedback, attested enrollment, the "swap now" button, one resolver per agent. Next cuts are listed in SPEC section 3.
- Rule check:

  | Rule | Status at module 0 |
  |---|---|
  | R1 public repo | secret and public-repo checks pass on all 18 tracked files; `.env.example` present; Quickstart says no code yet |
  | R2 commits | `module-0:` prefix, no trailers, pushed the same day |
  | R3 review | this entry |
  | R4 core loop | specified in SPEC section 1; nothing built yet |
  | R5 real web3 | stand-ins listed in SPEC section 6; nothing deployed yet |
  | R6 scope | two partners; features map to SPEC section 7 beats |

### module-1: hook core (2026-12-04)
- Commits reviewed: `3149867`..`62ef822` (the hook, TestToken, 81 tests), by two fresh-context reviews: one hostile review against SPEC.md and the project rules, and one money-path review. Then a second money-path review of the fix commits `62ef822`..`b00cc71`.
- Findings, first round (0 critical, 6 major once duplicates are merged, 8 minor):
  - [MAJOR] Dust trades always graded benign, because rounding put their execution price far from the pool's, so an agent could offset every toxic grade and never be blocked. Fixed in `ea8c681`: trades below `minAmount0` are not graded.
  - [MAJOR] A toxic trade could expire ungraded: in a quiet pool nobody closed its window, and a flood of trades could push it out of the ring buffer. Fixed in `930cdba`: `checkpoint()` grades `K` entries, and expiry claws back the allowance.
  - [MAJOR] A blocked agent whose node was later unenrolled (module 2's `refresh`) was priced `ANON` instead of refused. Fixed in `8fa6f28`.
  - [MAJOR] Re-enrolling with a new agentId or account, or moving the account to a new node, reset a negative score to 0. Fixed in `fb3bd53`: the score is inherited, and moving reverts `TradesPending()` while trades are queued.
  - [MAJOR] SPEC section 5 said holding the price off fair value "costs real money", which is false on Sepolia. Fixed in `b00cc71`: the limit now says it is cheap on a testnet.
  - [MAJOR] Score farming by count: many minimum-size benign trades reach `GOOD`. Not fixed in code (see below); written as a limit in `b00cc71`.
  - [MINOR] A 100% fee was allowed, fee order and `GOOD > FLOOR` were not checked, and the swap argument `params` shadowed the `params()` view. Fixed in `79f65e1`.
  - [MINOR] The amount0 estimate for token1-specified swaps can overshoot the allowance. Stated as a limit in `b00cc71`.
  - [MINOR] Anyone can front-run `initialize` with a bad price (module 3), and a third party could displace an account's node through `enroll` (module 2). Both are handed to those modules in docs/HANDOFF.md.
- Findings, second round, on the fixes (0 critical, 2 major, 4 minor):
  - [MAJOR] One agentId could back two enrolled records, so a toxic grade on the older one never reached a third record enrolled under that agentId. Fixed in `edf191d`: each agentId has one enrolled record.
  - [MAJOR] A record blocked only through its agentId let its account start a fresh record at score 0. Fixed in `edf191d`: enrolment reverts `PreviouslyBlocked()` when a predecessor is blocked through any part.
  - [MINOR] Trades below `minAmount0` kept the 0.30% identity fee while never being graded, so toxic flow split into dust escaped. Fixed in `584dcdd`: they are priced `ANON`.
  - [MINOR] A wrong comment on `_inherit`. Fixed in `edf191d`.
  - [MINOR] A swap priced at an identity tier whose real amount0 falls below `minAmount0` (a partial fill) is not queued. The value that escapes grading is under `minAmount0`; stated in SPEC section 5.
  - [MINOR] Expiry still depends on someone grading: a burst of more than `R × K` entries can make a toxic entry expire. Stated in SPEC section 5; the keeper (module 4) is told to call `grade(pendingCount())` when `pendingCount() > K`.
- Fixed in: `ea8c681`, `930cdba`, `8fa6f28`, `fb3bd53`, `79f65e1`, `b00cc71`, `edf191d`, `584dcdd`. All are test first; 96 tests pass.
- Not fixed, and why:
  - Score by count rather than volume. Grading by volume would change the score scale that the ENS mirror and the demo use. The TRUSTED allowance is already volume-weighted, which caps what farming buys. Written up in SPEC section 5, PROOF.md and ADR-0002.
  - Toxic if any window price is beyond the threshold, not only the closing price. This rule is stricter and catches moves that reverse inside the window; module 5's simulation measures the false-toxic rate before it is revisited.
  - Testnet manipulation cost, the amount0 estimate, and expiry under a sustained burst are stated limits.
- Rule check (rule-checker, fresh context, at `bf7609c`): ALL PASS.

  | Rule | Status at module 1 |
  |---|---|
  | R1 public repo | secret and public-repo checks pass on 42 tracked files; `.env.example` present; README Quickstart (`forge test`); submodules pinned |
  | R2 commits | every commit `module-N:`, no trailers, working tree clean, pushed |
  | R3 review | this entry; every cited hash resolves (`git cat-file -t`) |
  | R4 core loop | fee tiers, `AgentBlocked` refusal and grading built and tested locally (96 tests); the Sepolia demo and ENS mirror are modules 2–4 |
  | R5 real web3 | no mocks in `src/`; test scaffolding in `test/utils/` is labelled in the README; nothing deployed yet |
  | R6 scope | only the hook, the test token, tests and docs |

### module-2: identity (2026-12-04)
- Reviews, all in fresh context:
  - First round on `b91366b`..`4867bbd`: a hostile review against SPEC.md and the project rules, and a money-path review. The money review found nothing blocking.
  - Second round on the fixes, `835f840`..`987846e`.
  - Third round on `d3f63e0`.
- Findings, first round (1 critical, 0 major, 9 minor once duplicates are merged):
  - [CRITICAL] A third party could force-enroll an account that was not yet enrolled. It sends the account an ERC-8004 entry that names its own name, points that name at the account, and enrolls it. It then gets the name blocked, and every later enrolment of the account inherits the block. Fixed in `6f77b07`: only the account itself can call `enroll` (`NotTheAccount()`). The fork test replays the attack on the real `steady.nametag.eth`.
  - [MINOR] The setup script could repeat a 0.01 ETH top-up or register a second ERC-8004 entry after a crash or a receipt timeout. Fixed in `987846e`: it stops while a transaction is pending, saves the agentId at once, and refuses to register when the account already holds an unsaved entry. Both paths were dry-run on a local anvil fork.
  - [MINOR] `refresh` could be starved one call below the Universal Resolver, which the 1/63 gas check cannot see. Fixed in `7933397` with a 2M minimum gas.
  - [MINOR] A malformed ENSIP-25 answer reverted `refresh`. Fixed in `7933397`.
  - [MINOR] One account with two agentIds linked to one name could have its record reset by a third party. Closed by `6f77b07`.
  - [MINOR] Missing tests: the account moving itself, `NotTheAccount` on a fork, `refresh` after the agentId is transferred. Added in `6f77b07`.
  - [MINOR] Fork tests were pinned to blocks that free public RPCs stop serving after about 128 blocks. Fixed in `6f77b07`: they fork the latest block, with `FORK_BLOCK` optional.
  - [MINOR] Foundry can print `RPC_URL` in fork errors. README note in `dd8961a`.
  - [MINOR] The deployer key must never reach the server, since fleet keys derive from it. Handed to modules 3 and 4 in docs/HANDOFF.md and SPEC section 3.
- Findings, second round (0 critical, 2 major, 2 minor):
  - [MAJOR] A resolver could still make `refresh` revert. It answers with a huge revert reason or return value sized to the gas left, and the 1/63 check turned the failure into `OutOfGas` at any gas limit. Fixed in `d3f63e0`:
    - lookups are bounded static calls (at most 1,024 bytes copied, decoded by hand);
    - with the minimum in place, any failed lookup is a failed check.
  - [MAJOR] SPEC still had the keeper enrolling spawned agents, which `NotTheAccount` forbids. Fixed in `d3f63e0`: clones are provisioned ahead, the runner enrolls them from the clone's own account, and the server never holds the deployer key.
  - [MINOR] ADR-0003's gas-sweep text, and a setup error message that invited adopting an unknown ERC-8004 entry. Fixed in `d3f63e0`.
- Findings, third round (0 critical, 1 major, 2 minor):
  - [MAJOR] A resolver that answers honestly after burning all the gas it is given left the hook about 1/4096 of its gas after two lookups, so `refresh` reverted below about 20M gas. Fixed in `6f3946f`: each lookup is given exactly `LOOKUP_GAS` (400k), and the 2M minimum covers four full lookups.
  - [MINOR] The bomb tests did not exercise the 1,024-byte cap, and the guards in `_dynamic` were untested. Fixed in `6f3946f`: tests for an over-long, a short and a bad-offset answer.
- Mutation checks, run by hand on `6f3946f`. Removing each of these makes its test fail:
  - the gas cap: the gas-burner test
  - the answer cap: the over-long answer test
  - the `n < 32` guard: the short answer test
  - the offset guard: the bad-offset test
  - the caller check: the forced-enrolment fork test

  The bomb tests fail against the old 1/63 code.
- Fixed in: `6f77b07`, `7933397`, `987846e`, `dd8961a`, `d3f63e0`, `6f3946f`. All test first; 116 local, 17 fork and 8 TypeScript tests pass.
- Not fixed, and why:
  - The starved-resolver test records the property, but with the per-lookup cap no single guard removal makes it fail, so the 2M minimum's own effect is not isolated by a test. It stays because it is what makes every lookup get exactly 400k whatever the caller sends.
  - A resolver that needs more than 400k always fails the check. Stated in SPEC section 3.
  - `enroll` and `refresh` trust the Universal Resolver proxy and the ERC-8004 registry, both upgradeable by others. Stated in SPEC section 5.
  - `6f3946f` was checked by the mutation tests above, not by a fourth review round.
- Rule check (rule-checker, fresh context, at `504dfee`): ALL PASS.

  | Rule | Status at module 2 |
  |---|---|
  | R1 public repo | secret and public-repo checks pass on 68 tracked files; `.env.example` present; README Quickstart covers local, fork and TypeScript tests; npm versions exact, lock file committed, submodules pinned |
  | R2 commits | every commit `module-N:`, no trailers, working tree clean, HEAD equals origin/main |
  | R3 review | this entry; every cited hash resolves |
  | R4 core loop | identity half done: `enroll` and `refresh` tested against the real Sepolia name, Universal Resolver and ERC-8004 registry; fee tiers, the `AgentBlocked` revert and the ENS score mirror on Sepolia are module 3 |
  | R5 real web3 | no mocks in `src/` or `ens/src/`; no hardcoded addresses; test doubles in `test/utils/` labelled in the README; deployment addresses have code on Sepolia |
  | R6 scope | Uniswap v4, ENS and ERC-8004 only; nothing outside BUILD_PLAN module 2 |

### module-3: Sepolia deploy (2026-12-04)
- Commits reviewed: `321a30f`..`d95d03b` (deploy script, fleet setup, agent runner, keeper, PROOF links), by two fresh-context reviews: a hostile review against SPEC.md and the project rules, and a money-path review. The hostile reviewer also checked on chain, read-only: all 18 PROOF transactions have the status PROOF gives (the refused swap is status 0, the rest 1); `Swap.fee` matches `SwapPriced` for the ANON, VERIFIED and TRUSTED swaps; the refresh emits `Unenrolled(sniper)`; the deployed parameters match SPEC section 4.
- Money review (1 blocking, 11 should-fix):
  - [BLOCKING] One failing score write stopped every later keeper pass, checkpoints included, while the process looked healthy. Fixed in `d353673`: each score and prune is retried on its own (5 tries), the checkpoint runs in its own step, and only names under the parent are mirrored.
  - The keeper re-sent after a receipt timeout without looking the first transaction up. Fixed in `d353673`: nothing is sent while a keeper transaction is pending.
  - A reverted write counted as done, so a failed prune was dropped. Fixed in `d353673`: a reverted receipt throws, and the prune re-reads the records and `agentOf` after `refresh`.
  - Events already read were lost on restart. Fixed in `d353673` (a saved cursor and a fleet reconcile on start) and `c59a39a` (with no cursor, it starts at the pool's deploy block).
  - The fee ceiling was checked, not enforced. Fixed in `af390d7` and `d353673`: `maxFeePerGas` on every write.
  - The caps could be reset by `NAMETAG_STATE_DIR` and missed a send that errored after broadcast. Fixed in `af390d7`: the override works only under the test runner, and each swap is counted before it is sent.
  - An exact-output swap's input was bounded only by an optional price limit. Fixed in `af390d7`: `limitBps` is required, at most 500.
  - Two processes could sign with one key. Fixed in `e371ad9`: a pid lock file per key, shared by the runner, keeper, funding and setup.
  - `fund.ts` did not check the mover and anon accounts, and setup granted roles to the derived keeper key rather than the one the keeper uses. Fixed in `af390d7` and `d353673`.
  - The keeper's record roles cover every name on the resolver, and the deploy's approvals are unlimited. Stated in SPEC section 5 and PROOF in `207a47d` (see below).
- Hostile review (0 critical, 7 major, 7 minor):
  - [MAJOR] `broadcast/Deploy.s.sol/11155111/run-1796327959904.json` is the local-fork rehearsal filed under Sepolia's chain id. Its 8 receipts do not exist on Sepolia (checked: `eth_getTransactionByHash` returns null), so it reads as a second, conflicting deploy. Removing it is a deletion, so it waits for the founder's yes. Future rehearsals run on an anvil fork with `--chain-id 31337`, which is gitignored (`48eba01`).
  - [MAJOR] The deploy script wrote `deployments/sepolia.json` from its simulation, even without `--broadcast`. Fixed in `48eba01`: it writes only when broadcasting, and `npm run check:deployments` confirms every contract address has code and the pool is initialized. Verified: a simulation printed "not written" and left the file unchanged; the check passes on 26 addresses.
  - [MAJOR] PROOF implied a blocked agent cannot trade at all. It can still swap without its name, at the anonymous 1.00% fee (SPEC section 4). Stated in PROOF and the README in `1d2d6ae`.
  - [MAJOR] The README said the keeper replaces blocked agents with a clone, which is not built. Reworded in `1d2d6ae`; the clone (`steady-2`) is now in BUILD_PLAN module 4's row and done-when, with the keeper on the server.
  - [MAJOR] ×3: the keeper treated a reverted write as success, stalled on one failing item, and lost events on restart. Fixed in `d353673` and `c59a39a`, as in the money review.
  - [MINOR] A lagging node can return an empty log list. Fixed in `c59a39a`: each pass reads the last 12 blocks again, deduplicated. Verified: a replay from the deploy block found all 10 events and sent nothing, because every score and prune was already done.
  - [MINOR] "Exact match" on Sourcify (it reports `match`, since the build leaves out the metadata hash), and "TRUSTED with seven grades" (it was five). Fixed in `1d2d6ae`.
  - [MINOR] SPEC section 5 said the keeper writes only `nametag.score`. Fixed in `207a47d`.
  - [MINOR] A receipt timeout led to a re-send, and `recordUse` ran after the send. Fixed in `d353673` and `af390d7`.
- Not fixed, and why:
  - The deploy's unlimited approvals to Permit2 and the PositionManager stay. The script ran once and refuses to run again; changing it would make it differ from the recorded run. They cover only the deployer's own test tokens, and PositionManager settles only for the caller. Stated in PROOF.
  - The keeper's roles are resolver-wide, because ENSv2 grants a record setter per key across every name on a resolver. Stated in SPEC section 5 and PROOF.
  - Swap approvals to PoolSwapTest stay at ten times the need; PoolSwapTest settles only for `msg.sender`.
- Second round: a fresh money-path review of the fix commits `d95d03b`..`a4cf885` (1 blocking, 5 should-fix). It found the cursor never skips or rewinds, `nothingInFlight` cannot wedge on a dropped transaction, and the prune cannot loop. It closed findings 1, 2, 3, 6, 7, 11 and 12 of the first round.
  - [BLOCKING] Waiting for an unconfirmed keeper transaction counted as a failed try, so a queued prune could be dropped after five passes and the cursor then saved past its `AgentBlocked`. Fixed in `4affbbd`: a wait is not a try, and an item that really fails five times is saved in `keeper/.state/dropped.json` and retried on the next start.
  - Two processes could both take a stale lock, and an empty lock file read as stale. Fixed in `f693e61`: locks are created atomically (written aside, then hard-linked into place), a stale lock is taken over under a second lock, an unreadable lock counts as held, and locks are released on Ctrl-C and SIGTERM. Four new tests, including six processes racing for one dead lock.
  - ENS setup and `enroll` sent without the fee ceiling. Fixed in `4225316`: a viem hook caps every transaction a wallet client prepares, after the node or viem fills in its fees, and refuses to send when the base fee alone is above 2 gwei. Verified on Sepolia: a request for 50 gwei was prepared at 2 gwei.
  - The keeper exited if a transaction was pending at start, and a start block below the deploy block broke the overlap. Fixed in `4affbbd`. Verified: a replay asked to start at block 12265000 started at the deploy block, found all 10 events and sent nothing.
  - The caps comment claimed no environment variable could reset a day. Reworded in `4225316`: the caps stop a bug or a runaway loop, not the operator; the hard bound is what `fund.ts` sends.
- The fork rehearsal (first [MAJOR] above), on the parent session's instructions while the founder decides:
  - `ea97697`: the deploy script refuses to broadcast to a local anvil fork that keeps Sepolia's chain id. Verified: it refused on such a fork and wrote no broadcast file; it passes on a fork started with `--chain-id 31337`; the real Sepolia RPC does not serve `anvil_nodeInfo`.
  - `492ce24`: PROOF names the real run's broadcast record and marks the rehearsal file. Nothing links to it.
- `4affbbd`, `f693e61`, `4225316` and `ea97697` were checked by tests and live runs, not by a third review round.
- Rule check (rule-checker, fresh context, at `34b8453`): ALL PASS.

  | Rule | Status at module 3 |
  |---|---|
  | R1 public repo | secret and public-repo checks pass on 87 tracked files; `.env.example` present; README Quickstart plus the Sepolia run order |
  | R2 commits | every commit `module-N:`, no trailers, working tree clean, HEAD equals origin/main |
  | R3 review | this entry, two money rounds and a hostile review; all 15 cited hashes resolve |
  | R4 core loop | on Sepolia: a swap at each tier with its LP fee, `AgentBlocked` emitted and then the refused swap (status 0), the keeper's score writes, and the prune |
  | R5 real web3 | `npm run check:deployments`: 26 contract addresses with code on chain 11155111; no mocks in `src/`, `ens/src/`, `agents/src/` or `keeper/src/` (`MockUSDC` is the ENS registrar's own Sepolia payment token) |
  | R6 scope | deploy, fleet, runner and keeper only; the fleet regrowth moved to module 4, not built early |

  Tests at `34b8453`: 116 local Solidity, 29 TypeScript, typecheck clean. The fork-rehearsal broadcast file stays, marked in PROOF, until the founder answers.

### module-4: live page, MCP endpoint and server (2026-12-04)
- Commits reviewed: `2221a6d`..`2afeae7` (ADR-0005 and ADR-0006, the server's reads and `/mcp`, the job queue and spend limits, demo swaps, the faucet, the regrowth, the page, the browser test, visitor names, docs). Four fresh-context reviews: two money-path rounds before the spending code landed, one money-path round plus a re-check on the visitor-name claim before it landed, and a hostile review of the whole module against SPEC.md and the project rules.
- Money review, runner and faucet (2 blocking, 5 should-fix), all fixed before the code landed in `79075fd` and `a2f2e22`:
  - [BLOCKING] A gas drip to a contract whose `receive()` burns gas would be estimated near the block limit and paid by the faucet. Fixed: drips go only to plain accounts, with a gas estimate capped at 250,000 (a 21,000-gas drip to a fresh account reverted out of gas, so a fixed 21,000 was not enough; FACTS).
  - [BLOCKING] The queue remembered only the first unknown hash, often a mined approve, so the next job could send while a swap was still pending. Fixed: every unknown hash is kept and looked up, and the key's pending nonce is checked too (`server/src/jobs.ts`, tested).
  - Network errors read as "dropped" (only a definite not-found frees the key now); job errors redacted; limits checked before chain reads; `Object.hasOwn` for the demo label; one writer per key across machines (stated in HANDOFF).
- Money review, visitor-name claim (1 blocking, 5 should-fix), fixed before it landed:
  - [BLOCKING] A visitor holding every role, ROLE_SET_RESOLVER on its name and `ROLE_UPGRADE` on its resolver could make the keeper pay a near-block-limit transaction on every grade. Fixed in `b4cfa6f` and `d80f5f8`: the visitor gets every role but upgrade; the keeper writes only to the resolver the page made for the name's owner, still on the ENS implementation, refuses an estimate above 300k, sends with at most 400k, and caps visitor writes at 12 per name and 200 a day. `test_aVisitorCannotUpgradeItsResolverOrGrantItselfTheRole` shows the role errors on a Sepolia fork, with a control upgrade.
  - Limits kept 7 days, so the 30-day address cap reset after a week; fixed in `13d0ae9` (31 days, tested across a save and a restart).
  - Nothing proved the caller controlled the address; fixed in `b4cfa6f`: the visitor's key signs the claim (EOA only, since the hook names the swapper by `tx.origin`).
  - A failed claim stranded the visitor; fixed in `13d0ae9`, `b4cfa6f` and `c5adedd`: limits come back when nothing was sent, a successful receipt is the result, the page adopts a name the account already owns, and polling stops on "unknown".
  - No lock per label; fixed in `b4cfa6f`. A visitor's ENS score is self-attested; stated in SPEC sections 4 and 5, ADR-0006 and PROOF.
  - Re-check: no blocking issue, all six closed; its four small items (retry check refuses an upgradeable resolver, the implementation-slot check, EOA-only signatures, SPEC section 5 wording) are in `b4cfa6f` and `d80f5f8`.
- Hostile review of `338188a`..`c5adedd` (1 critical, 4 major, 7 minor):
  - [CRITICAL] viem's CCIP-Read was on for the server's reads, so a looked-up name whose resolver reverts `OffchainLookup` could make the server fetch any URL from inside the founder's shared server. Fixed in `f899627`: `ccipRead: false` on every client; on-chain names still resolve (FACTS).
  - [MAJOR] Anyone could press "Swap as steady" and push the price to make its trades grade toxic until it was blocked for good. Fixed in `8f1a8c3`: the server stops trading `steady` and `steady-2` while this trade and every one waiting to be graded, all toxic, would reach the floor (`couldReachFloor`, tested with the live params). The TRUSTED tier can still be griefed on Sepolia; stated in SPEC section 5 and PROOF.
  - [MAJOR] Regrowth would re-spawn `steady` as `steady-2` if `steady` itself were blocked. Fixed in `8f1a8c3`: the clone is enrolled only while its source is live and another fleet agent is blocked.
  - [MAJOR] `/mcp` errors could carry a keyed RPC URL. Fixed in `f899627`: every tool error is redacted to one line, tested.
  - [MAJOR] PROOF had no visitor-name transactions. Fixed in `2afeae7`, from two live runs of the browser test (one after the fixes).
  - [MINOR] The page said every number came from chain; it shows a hardcoded "of 6", a TRUSTED fallback and server limit counters. Fixed in `b375763` (the claims now say which numbers come from chain).
  - [MINOR] "ENS records pruned" for any blocked agent (only fleet names are pruned), and a missing name cached forever in the feed. Fixed in `b375763`.
  - [MINOR] The clone traded at once after every restart, and the faucet's money test checked only constants. Fixed in `8f1a8c3` (the last trade time is kept; the drip rule is a tested pure function).
  - [MINOR] HANDOFF named the server's env file path. Fixed in `b375763`; the path stays in earlier history, which is not rewritten.
  - Not fixed: commits within a task were pushed seconds apart (R2 bursts). Each is one small change with its own message; history is not rewritten.
- Also found while verifying: the resolver deploy for a claim used 2,502,019 gas on live Sepolia, 7.6x the fork, near the 3M cap; the cap is 4M in `8f1a8c3`. A prize audit for the midpoint rerun asked for `payment-preference` and the ENSIP-25 link in `get_agent`: added in `f8d7d2c`.
- Rule check (rule-checker, fresh context, at `08a004b`): ALL PASS.

  | Rule | Status at module 4 |
  |---|---|
  | R1 public repo | secret and public-repo checks pass on 134 tracked files; `.env.example` present; README Quickstart, a keyless local run and the browser test |
  | R2 commits | every commit `module-4:`, no trailers, working tree clean, HEAD equals origin/main |
  | R3 review | this entry; all 13 cited hashes resolve |
  | R4 core loop | PROOF: a swap at each tier with its LP fee, `AgentBlocked` and the refused swap; live, visitors pay the anonymous and the PROBATION fee from their own wallets |
  | R5 real web3 | `npm run check:deployments`: 26 contract addresses with code on chain 11155111; no mocks outside tests (`MockUSDC` is the ENS registrar's own Sepolia payment token) |
  | R6 scope | the live page serves the demo beats (no-wallet swap, refusal, visitor names, MCP); nothing outside SPEC |

  Tests at `08a004b`: 116 local Solidity, 23 fork, 77 TypeScript, typecheck clean, 2 Playwright against the live page. The other sites on the founder's server answer with the same HTTP status as before module 4.

### module-5: simulation and proof (2026-12-04)
- Commits reviewed: `537410a`..`4717428`: the LP simulation (ADR-0007), the report, `scripts/check-proof.mjs`, the full prune and the README permalinks. There were three fresh-context reviews. A money-path review of the prune and the keeper grant ran before that code landed, and it was re-checked on `9de49e6` and `529e6f1`. The hostile review covered the whole module against SPEC.md and the project rules.
- **Money review, full prune (before it landed).** All findings were fixed before `9de49e6`:
  - `prune` now reads `agentOf` and acts only on a name the hook reports blocked.
  - `ens:setup -- --keeper` checks the derived keeper address against the deployments file before granting anything, and sends no gas top-up.
  - `npm run ens:setup --keeper`, without the `--`, is refused, since npm would swallow the flag.
  - The full setup no longer writes a blocked agent's records again.
- **Money re-check** (1 blocking, 4 should-fix), fixed in `80f5d2e`:
  - [BLOCKING] `npm run ens:setup keeper` would have run the full setup with the keeper as a fleet agent. That would sign from the Mac with a key the server uses, a second writer on one nonce sequence, and would give the keeper a seventh setter key. The same held for `faucet`, `mover` and `anon`. Fixed: those labels, and any label not shaped like an ENS label, are refused before any key signs.
  - `-- --keeper sniper` silently ignored `sniper`; extra arguments are now refused.
  - The documented `npm run ens:setup steady sniper` threw on the blocked `sniper` before the keeper step. Now it skips a blocked agent with a log line and leaves its entry as it is (SPEC section 3).
  - PROOF's leaked-key limit now also says the key could write a false `nametag.score` on a fleet name, or put the link back on the pruned `sniper` (`enroll` still refuses it). It holds root `setText` on each visitor resolver too.
  - The re-check confirmed that the `revokeRoles` sentence is stated honestly ("read from the ENS docs, not tried here").
- **Hostile review of `9e19923`..`4717428`** (3 major, 5 minor):
  - [MAJOR] A generated sentence said "the informed agent's trades still happen". With ±1% news, the blocked agent skipped 278 trades in `nametag`. Fixed in `3eb5417`: the sentence now depends on that count; otherwise it gives the informed and arbitrageur markout losses in both pools.
  - [MAJOR] The text credited the hook with what a flat 1.00% fee on unnamed flow does, and did not say that rotation cancels the informed-agent effect. Fixed in `3eb5417`, with no setting or run changed. The generated text, PROOF's limits and the README's limits now say:
    - the gain comes from charging unnamed flow 1.00%;
    - with flow fixed, a flat 1.00% pool would likely earn the LP at least as much (reasoning, not simulated);
    - Nametag's case against that pool needs flow to respond to price, which is not simulated;
    - an informed agent that comes back under a new identity each time it is blocked costs the LP what it costs in the static pool (−478 against −479 ntUSD a run with ±2% news).
  - [MAJOR] check-proof checked only receipt status, so PROOF's prune claims could be false while it passed. Fixed in `9edd56e`. It now also checks:
    - each tier swap's `SwapPriced` tier and fee;
    - that the refused swap, replayed now from its own sender, still reverts `AgentBlocked` for a blocked node;
    - that each prune transaction is the keeper's `setText` of the named key on `sniper` (or its `refresh`);
    - that sniper's three keys read back empty through the Universal Resolver, with a control read on `steady`.

    Verified: with a wrong fee and a wrong transaction swapped into PROOF, it fails on both (39 passed, 2 failed). Restored, it reports 41 passed, 0 failed.
  - [MINOR] git cannot show that the settings were fixed before the first run. Fixed in `3eb5417`: the generated settings line says this is our own account.
  - [MINOR] PROOF said the arbitrageur trades to the fair price; it trades to the edge of its fee band. Fixed in `3eb5417`.
  - [MINOR] `--rerun` left the committed results rewritten. Fixed in `9edd56e`: the file is restored after the comparison. A permalink range must also end on a closing brace, and a missing commit suggests `git fetch`.
  - [MINOR] SPEC section 4 changed from "parameters to be tuned by the simulation before the Sepolia deploy" to "measures, does not retune". This is a change of plan, not a fix:
    - the hook was deployed in module 3, before the simulation existed;
    - a new parameter set means a new hook and pool (ADR-0004);
    - ADR-0007 records it, and PROOF reports the false-toxic rate at the deployed parameters.
  - Not fixed:
    - The books test checks token conservation, not which flow each swap is booked to. PROOF now says so.
    - The permalink check cannot check that a README sentence describes its code; the check-proof header says so.
- **Verified on Sepolia:**
  - the keeper's `agent-endpoint[mcp]` grant ([0x61b85e44…](https://sepolia.etherscan.io/tx/0x61b85e449f5241d3229167fc067a0a6177ab80b02707a55342c56f671571a927)) and the keeper's start-up prune clearing it on `sniper` ([0x9c8b92d1…](https://sepolia.etherscan.io/tx/0x9c8b92d12c6146543019d0954bec15662ef66fd05602edd939cb145755077440));
  - sniper's three keys read back empty; steady's records are untouched;
  - the other sites on the founder's server answer with the same HTTP status before and after the redeploy (11 hosts).
- **The simulation re-run** (`node scripts/check-proof.mjs --rerun`, at `4717428`) reproduced `sim/results.jsonl` byte for byte.
- Rule check (rule-checker, fresh context, at `2731143`): ALL PASS.

  | Rule | Status at module 5 |
  |---|---|
  | R1 public repo | secret and public-repo checks pass on 144 tracked files; `.env.example` present; README Quickstart; `npm run sim` and `node scripts/check-proof.mjs` need no keys |
  | R2 commits | every commit `module-5:`, no trailers, working tree clean, HEAD equals origin/main |
  | R3 review | this entry; all 8 cited hashes resolve |
  | R4 core loop | `node scripts/check-proof.mjs`: 41 passed, including each tier swap's `SwapPriced` fee, the refused swap replayed now (`AgentBlocked`) and the prune of `sniper` |
  | R5 real web3 | `npm run check:deployments`: 26 contract addresses with code on chain 11155111; no mocks outside tests (`MockUSDC` is the ENS registrar's own Sepolia payment token); the simulation runs the deployed hook's code locally and says so |
  | R6 scope | BUILD_PLAN module 5 (the simulation, PROOF, check-proof) plus the two gate items (README permalinks, full prune); nothing outside SPEC |

  Tests at `2731143`: 121 local Solidity (5 in `test/sim`), 77 TypeScript, typecheck clean.

### module-6: README, feedback, demo script, submission prep (2026-12-04)
- Commits reviewed: `9ef0281`..`6a3a626`. They cover the flat 1.00% pool, FEEDBACK.md, the README pitch, the demo script and the fixes below. Three fresh-context reviews ran: two passes of a judge-style review of the demo script, a prize-rules audit, and a hostile review of `def3fca`..`203e214` against SPEC.md and the project rules. No money path changed in this module (docs, the report script and test-only simulation code), so no money review ran.
- **The flat 1.00% pool, measured.** The ADR-0007 addendum fixed its settings in `9ef0281` (05:04). The run landed in `6d3f738` (05:19) and the report in `5585a19`. It was added after the fixed-flow result, and the addendum says so.
  - With flow held fixed, the flat pool's LP earned more than the Nametag pool's in all 40 runs: 1,147 against −1,084 ntUSD a run with ±2% news, and 3,108 against 803 with ±1%.
  - The honest agents' row is 98.7% and 97.7% of that gap. They paid 88.1% and 90.1% less in fees in the Nametag pool.
  - Pools 0–2 are unchanged from `def3fca` in all 40 runs: the hostile review compared both results files as parsed JSON.
- **Demo script review, pass 1** (8 edits, applied in `073cc8d` and `203e214`). Fixed:
  - "every run" against the static pool, where ±1% news gives 19 of 20;
  - a pool-income line that was mostly `mover`'s scripted fees;
  - steady-2's tier and allowance, now read off the screen;
  - the MCP endpoint said for `sniper`, which was pruned;
  - Etherscan's missing revert reason, now said on camera;
  - the retake timing for the MCP quote;
  - the block wording;
  - pacing. Every beat is now 100–138 words a minute, and the fee ladder fits the first frame at 67% zoom.
- **Demo script review, pass 2** (5 edits, applied in `773b179`):
  - the block line says the account can still trade, as a stranger, at 1.00%;
  - steady-2's allowance is shown on its lookup card;
  - the MCP quote waits until steady's swap is graded;
  - the simulation beat names identity rotation.
- **Prize-rules audit.** Each agent's name records one account, and no record lists the accounts an agent operates with each one's signed consent. Not built; stated as a limit in PROOF in `e720fb2`. The audit's other gaps are founder-only steps (HANDOFF).
- **Hostile review of `def3fca`..`203e214`** (2 major, 6 minor):
  - [MAJOR] README:13 said the Nametag pool's LP beat the static pool's "in every run"; with ±1% news it was 19 of 20. Fixed in `27c9a4e`: "39 of 40 runs", and "all 40" against the flat pool.
  - [MAJOR] FEEDBACK section 2 said the template's three-argument `initializePool` call "fails against the pinned" periphery. It does not.
    - `abi.encodeWithSelector` is not type-checked, and the decoder ignores the extra `hookData`, both at `eeb3eff` and on v4-periphery `main`.
    - Line 3 also said every point was hit in this repo.
    - Fixed in `30fcc7a`: the point now says the argument is silently dropped, and section 1 and section 2's first bullet say they were found while reading the source.
    - Verified: `PoolInitializer_v4.sol:13` takes `(PoolKey, uint160)` at the pin and on `main`. The template's `01_CreatePoolAndAddLiquidity.s.sol:69` passes `hookData`.
  - [MINOR] SPEC section 7 lagged DEMO.md after `203e214`. Synced in `773b179`; the simulation row followed in `6a3a626`.
  - [MINOR] The report's flat-pool paragraph had three wordings the data did not choose. None was false on the current data. Fixed in `68ba2b7`; README:14 had the same wording, fixed in `27c9a4e`. The regenerated text changes only in wording, and check-proof passes 41 of 41.
    - It hard-coded "their named tier's 0.30% or 0.05%", which would be false once an honest agent is blocked.
    - It credited the gap to "named agents with good records", though about a fifth of the discount goes to enrolled agents at 0.30%.
    - It tested the net gap before making a claim about fees.
  - [MINOR] DEMO's "Grading cut the loss to an informed trader by a third" named the wrong cause. The markout loss is unchanged: 565 against 563 ntUSD a run. The gain is fees: the agent paid 86 ntUSD a run in the static pool and 260 in the Nametag pool, at 1.00% once blocked. Fixed in `6a3a626`, with the source line.
  - [MINOR] DEMO said the beats follow the page from top to bottom, but beats 3 and 9 jump back up. Its fallback also pointed beat 3 at the no-name row, which is beat 1. Fixed in `6a3a626`.
  - [MINOR] The message of `213d5d5` says "eight" frictions; FEEDBACK.md has seven. Not fixed, since commits are never amended.
  - [MINOR] The report printed "better by 0 … better in 0" on a zero difference. Fixed in `68ba2b7`.
- **Verified:**
  - **README Quickstart from a fresh public clone at `073cc8d`, with no `.env`:** 121 Solidity tests, 77 TypeScript tests, typecheck clean and the web build. The server answered `/`, `/api/status` and `/mcp` (`get_agent`, `quote_fee`). The whole run took 174 s.
  - **The live page in a fresh browser profile with no wallet:** the feed loads, and "Swap with no name" landed as [0xdf03585e…](https://sepolia.etherscan.io/tx/0xdf03585eb5b43e51b9efc0f3e27c715931f8c7abbaaddcd02f579fbd0e4c3a55).
  - **Simulation re-run:** `node scripts/check-proof.mjs --rerun` reproduced the four-pool `sim/results.jsonl` byte for byte.
  - **At `6a3a626`:** check-proof 41 of 41; check-secrets and check-public 0 errors on 145 tracked files.
- Rule check (rule-checker, fresh context, at `315bff6`): R2 failed on one uncommitted line in this entry, the pace figure corrected to 100–138. It is committed with this table. All other rules pass.

  | Rule | Status at module 6 |
  |---|---|
  | R1 public repo | secret and public-repo checks pass on 145 tracked files; `.env.example` present; README Quickstart, run from a fresh public clone |
  | R2 commits | all 14 commits after `def3fca` are `module-6:`, with no trailers; HEAD equals origin/main |
  | R3 review | this entry; all 13 cited Nametag hashes resolve (`eeb3eff` is v4-periphery's commit, not ours) |
  | R4 core loop | `node scripts/check-proof.mjs`: 41 passed, 0 failed |
  | R5 real web3 | `npm run check:deployments`: 26 contract addresses with code on chain 11155111; no mocks outside tests (`MockUSDC` is the ENS registrar's own Sepolia payment token); stand-ins labelled in the README |
  | R6 scope | BUILD_PLAN module 6: README, FEEDBACK.md, the demo script, and the flat pool per the ADR-0007 addendum; no new feature |

  Tests at `6a3a626`: 121 local Solidity, 77 TypeScript, typecheck clean.

### module-6: landing page and app redesign (2026-12-04)

- **Scope:** `e9d55bc..b3dfafe`. The one-page site became a landing page at `/` and an app at `/app` (Swap, Name tag, Live, Agents, MCP) that takes any EIP-6963 browser wallet.
- **Reviewer:** hostile-reviewer, fresh context, on the diff against SPEC.md, AGENTS.md and the rules table. check-secrets and check-public: 0 errors on 155 tracked files.
- **Findings and fixes:**
  - [MAJOR, blocking] A cancelled or replaced transaction was saved as a finished step. viem's `waitForTransactionReceipt` returns the replacement's receipt, and a cancel (a 0-value self-send) succeeds, so a cancelled link or enroll was stored as done. Fixed in `ee06f86`: `waitMined` (web/src/wallet.ts) accepts a sped-up copy and throws on a cancel or a different transaction; steps save the hash that actually landed.
  - [MAJOR, blocking] A swap or registration that took more than viem's 180 s timeout re-enabled the button while the transaction was still pending, inviting a second send (AGENTS.md: never retry an unknown payment blindly). Fixed in `ee06f86`: the page waits with no timeout, keeps the step busy, and links the sent transaction on Etherscan.
  - [MAJOR] Copy said a blocked agent's pool "never trades with it again under that name, account or agent id", and "Front-runners don't get in". A blocked account can still swap with no name at 1.00% (SPEC section 5; `blockedAccount` is checked in `enroll`). Fixed in `1ab1ad4` on the landing page and in the fleet section: swaps under the name revert, the name, account and agent id can never enroll again, and the account pays the stranger's fee without a name.
  - [MINOR] Fixed in `1ab1ad4`: "Regulars pay 0.05%" now says "as little as" (the allowance); the lede no longer says the hook reads ENS on every swap (it checks ENS at enrollment); the MCP line names live fleet agents only (sniper's record is pruned); the footer and the Live tab no longer say "every number" or "every event"; the door pairs the recorded refusal with the name the refusal check is about, not the newest blocked row.
  - [MINOR] Fixed in `7ef781b`: a name forgotten with "Start over" is remembered per account in localStorage, so the feed lookup does not bring it back after a reload; balance and name lookups that finish after an account switch are dropped.
  - [MINOR] Fixed in `ee06f86`: the faucet button shows only while the faucet can still serve this visitor today; past that, the card says when it serves them again. Rejecting the swap after the approval landed no longer says "Nothing was sent".
  - [MINOR] Not fixed: "Use it" on a name the account already holds goes through ERC-8004 registration again, because the name check does not return an agent id. A visitor who registered and then lost the page's state gets a second registry entry. The Live tab's filter counts come from the loaded rows (200 at most), not the server's totals.
- **Verified:**
  - Typecheck clean, `npm run test:ts` 77 of 77, `web:build` passes.
  - In the browser, with a mock wallet that forwards reads to the public Sepolia RPC and rejects every send: steady connects and is offered "Swap 100 ntUSD as steady.nametag.eth"; rejecting it shows the cancel message and nothing is sent; an empty account on an IP that used today's faucet sees "Not enough ntUSD" and when the faucet serves it again; a wallet that does not announce itself connects on a click in the app's first frame (`ebc3be9`); a wallet that announces itself is listed alone.
  - `npm run test:e2e` against the live page at `1a53240`: the no-wallet test passed (landing page, refusal, a demo swap landed). The own-wallet test failed at connect: the click landed before the injected wallet was listed. Fixed in `ebc3be9` and checked on the live page: the injected wallet connects on the first click. The rest of that test (faucet, swap, name claim) could not run today: this machine's IP has used its faucet and claim limits (rolling 24 hours).

### module-6: the village at /play (2026-12-04)

- **Scope:** `3a6fe4e..858622d`. A walkable 2D village at `/play` (ADR-0008): Phaser 4.2.1 and Kenney's CC0 tiles draw the pool as a street, every move is one row of `/api/feed`, and each place opens a panel the app at `/app` already has. `/` and `/app` each gained one link.
- **Reviewer:** hostile-reviewer, fresh context, on the diff against SPEC.md, AGENTS.md and the rules table. It ran typecheck, `web/test/village.test.ts` (11 of 11), a build (Phaser only in the PlayRoot chunk), check-secrets and check-public (0 errors), and `replayOf`, `whoOf` and `lastTiers` on the live feed. No browser.
- **Findings and fixes:**
  - [MAJOR] Clicking the map did not focus it, because Phaser cancels `mousedown` on its canvas, so the arrow keys did nothing until the map was reached with Tab. Fixed in `d4fd9d4`: the map takes focus on `pointerdown`. Also fixed there, found while checking: a key tap shorter than a frame took no step.
  - [MAJOR] A walk started before a panel opened could arrive and swap the open panel for another, unmounting a swap that might be waiting on the wallet. Fixed in `d4fd9d4`: opening a panel stops the walk, and arriving or pressing E opens nothing while a panel is open.
  - [MAJOR] Replayed events looked live on the map, and every row that arrived after load said "Just now", including rows held behind a panel or indexed a poll late. PROOF overclaimed "only events the hook emitted while the page was open". Fixed in `d4fd9d4` (a "Replay of earlier swaps" label on the map while replays play; live rows show their own block time) and `f2f161b` (PROOF says when a row can play late).
  - [MAJOR, not yet in the data] An agent blocked by its own swap could lose its BLOCKED tag. The hook emits Graded and AgentBlocked before that swap's SwapPriced, which carries no name, so the swap beat walked the agent out of the lock-up and tagged it ANON, and `lastTiers` read ANON first. Fixed in `cda6bdb`: within one transaction the swap plays first, a block always wins in `lastTiers` and in the scene, and the log line says "sniper's account, with no name". Tested.
  - [MINOR] Fixed in `cda6bdb` and `d4fd9d4`: the visitor's own beat is never dropped in a burst, and skipped beats still reach the log; the visitor's name tag keeps their name after their own swap; the graded line no longer claims it was the agent's last trade; an event with a node but no resolved name plays its own character; one failing beat cannot stop the queue; focus returns to the map after a panel opened from the prompt; the log region is always in the page, so its first line is announced, and the place you stand at is announced; the empty log says when the server did not answer.
  - [MINOR] Not fixed: the landing page's link to the village is hidden below 760 px with the rest of its nav; phones reach `/play` from the app's tab bar.
- **Verified:**
  - Typecheck clean, `npm run test:ts` 90 of 90 (13 village tests), `web:build` passes, check-secrets 0 errors.
  - In the browser at `d4fd9d4`, on the dev server against the live feed: the replay label shows during the replay; a click on the plaza walked there and focused the map; two arrow taps took two steps; clicking the shop's label and then "The gate" in the list kept the gate's panel open and stopped the walk; closing a panel opened from the prompt put focus on the map; a live beat's log line read "At 10:18", its row's own time, with no replay label; no errors on that page load.
  - Not checked in the browser: the self-block order (no such transaction on Sepolia yet; covered by a unit test).

### module-6: the town is the front door (2026-12-04)

- **Scope:** `69d1695..acbed40`, plus the doc commits `942ad70` and `b522664`. The site opens as a game (ADR-0009):
  - `/` and `/play` are a 36 by 24 Phaser town with a title screen, keepers who talk, a dialogue box, a HUD and a touch stick;
  - six quests are finished by the visitor's own chain events;
  - other visitors walk the town live over a presence socket at `/ws`;
  - the landing page moved to `/classic`.
- **Reviewer:** hostile-reviewer, fresh context, on the diff against SPEC.md, AGENTS.md and the rules table. It ran typecheck, `npm run test:ts` (103 of 103) and `web:build`, and sent crafted requests to a local server.
- **Findings and fixes:**
  - [CRITICAL] One unauthenticated upgrade request (`GET //:99999`) crashed the server. `new URL` threw inside the `upgrade` listener, and the HTTP handler had the same pattern. Fixed in `acd6766`: `requestUrl` (server/src/http.ts) returns null on a URL that does not parse, and both handlers answer 400. Covered by a test that sends the raw request and connects afterwards.
  - [MAJOR] After switching from a funded, enrolled account to an empty one, the first render paired the new account with the old balances and name. `coins` and `nametag` could then be kept as done for the wrong account. Fixed in `d5b9bf5`: the wallet provider clears balances and name in the same render as the account change, so no consumer sees the pair.
  - [MAJOR] Every move was serialized once per receiver. With 150 visitors that is about 180k sends a second on the event loop that also runs the faucet and the demo runner. Fixed in `3f72059`:
    - moves and emotes go out in one `tick` message every 200 ms for the whole town, serialized once;
    - a burst of steps is one cell per visitor;
    - IPv6 is also capped at 12 connections per /48.
    - Declined: dropping moves to a cell that is not adjacent. A dropped message would leave the server's cell stale and then reject every later step. A teleport is only drawn as a glide, and cells must still be walkable.
  - [MAJOR] The rate limit had almost no headroom. Walking (150 ms a step) while emoting came to 39.6 messages per 5 s against a limit of 40, so a burst after a network stall cut the visitor off for 60 s. Fixed in `3f72059`: 80 per 5 s.
  - [MINOR] Fixed in `823124d`: the "Watch the gate" quest could miss the demo swap's beat when the panel was closed before the job finished. The town now records each hash as soon as the job reports it. Dialogue lines and quest notes no longer fall back to hardcoded fees before `/api/status` answers, and no note is kept until it does.
  - [MINOR] Fixed in `734261b`:
    - an old socket's late `close` could clear the peers of a new connection; its handlers are detached on cleanup;
    - the title's comment and ADR-0009's title-screen line now match the as-built rule that presence carries no names.
  - [MINOR] Fixed in `3f72059`: the Origin check used the first `X-Forwarded-Host` entry, which a script can set. It now uses the last entry, which Apache appends.
- **Verified:**
  - Typecheck clean, `npm run test:ts` 109 of 109, `web:build` passes, check-secrets and check-public 0 errors.
  - In the browser, on the dev server against the live API with a local presence server and two tabs:
    - each tab showed "1 other visitor here";
    - a wave in one tab appeared over that visitor in the other;
    - steps in one tab moved that visitor in the other;
    - no console errors.
  - Live, at `734261b` behind Apache:
    - two scripted visitors got welcome and join, and a tick carrying one move and one wave;
    - a fifth connection from one IP got 429, and a foreign Origin got 403;
    - while this machine held its 4 slots, a visitor from the server's own IP connected, so Apache passes X-Forwarded-For on upgrades;
    - `//:99999` on the backend returned 400 for an upgrade and for a plain GET, and the pm2 restart count did not change;
    - `/`, `/play`, `/classic`, `/app` and `/api/status` return 200, and the game chunk is served.
  - Not checked in a browser: the account switch (no wallet extension here). It is covered by reading the provider's render order.

### module-6: five maps for the town, and the demo script after a judge simulation (2026-12-04)

- **Scope:** `c7d2ff8..47c7380`. The town has five maps, picked on the title screen beside the character (ADR-0010): meadow, autumn, snow, night and crypt. Every map has the same cells, places and keepers; only the tiles, the palette, the light and the weather change. `docs/DEMO.md` was rewritten to 11 beats (3:46).
- **Reviewer:** hostile-reviewer, fresh context, on the diff against SPEC.md, AGENTS.md and the rules table. It ran typecheck, `npm run test:ts` (114 of 114) and `web:build`. It read Tiny Town's pixels to find which frames hold each recoloured colour, and checked the script's spoken numbers against `/api/agent`, docs/PROOF.md and the README.
- **Findings and fixes:**
  - [MAJOR] Beat 9 said "every move in it is a chain event", but visitors walk over the presence socket, which the README says is not on chain. Fixed in `0f70019`: "every agent that walks through its gate is a chain event … Other visitors walk it with you, off chain."
  - [MINOR] The new beat order left 1:10 between steady's swap and the MCP quote, and grading takes about two minutes, so in one take the quote could answer VERIFIED while the script says TRUSTED. Fixed in `0f70019`: beat 8 now starts with a cut pause until steady's card reads "0.00 waiting to be graded".
  - [MINOR] "Thirty-nine" was credited to the README section "What the LP gets", which has only the ±2% half. Fixed in `0f70019`: the script cites the README's opening list for the total, and docs/PROOF.md's "±2% news" and "±1% news" tables for each half.
  - [MINOR] Picking a map while an agent passed through the gate re-skinned the gate shut. Fixed in `2cd4c2a`: the scene keeps the gate's state and re-applies it after a re-skin.
  - [MINOR] Reduced motion was read only when a map was drawn, so turning it on later left the lights flickering and the weather falling. Fixed in `2cd4c2a`: a change of the setting redraws the light and weather.
  - [MINOR] Snow's dirt colours also appear in houses, doors, fences and tree trunks (frames 15, 16, 63, 68–75 and others), so snow greyed them too. Fixed in `c370bb8`: grass and leaf colours change anywhere, and the dirt colours change only inside the nine path frames. A new test puts the same brown in a path frame and a trunk frame.
  - [MINOR] Each pick of snow or autumn fast-forwarded 960 particle steps at once, which stutters when arrowing through the picker. Fixed in `2cd4c2a`: steps of 100 ms, 160 in all.
- **Checked and found sound by the reviewer:**
  - no leaks across repeated map changes (old tilemap, light tweens, emitters, two recoloured textures at most);
  - the maps never change `walkable`, presence validation, quests or the chain beats;
  - the opaque dungeon tiles stand only on dungeon ground;
  - the picker is one Tab stop with wrapping arrow keys and a live line;
  - the script's other numbers match their sources: steady-2 live, sniper's −6/2, the VERIFIED tx, a third, −478 against −479, and the beat times sum to 3:46.
- **Verified:**
  - Typecheck clean, `npm run test:ts` 115 of 115, `web:build` passes, check-secrets and check-public 0 errors, `node scripts/check-proof.mjs` 41 of 41.
  - In the browser on the dev server, the snow map draws snowy ground and trees while the bank's doors, the signs and the trunks keep their brown. No new console errors.
  - Live, at `0f70019`: `/`, `/play`, `/classic`, `/app`, `/api/status` and `/api/feed` return 200. The served game chunk is the same file as the local build and contains the gate, motion and path-only recolour code. The other sites on the host answered as before the deploy.
  - Not checked in a browser: turning reduced motion on while playing (it can't be toggled here), and a map change mid-swap. Both are covered by reading the code.

### module-6: gas per swap (2026-12-04)

- **Scope:** `6a7e066..facad60`. `npm run gas` (`agents/src/gas.ts`) measures gas per swap on a local anvil fork of Sepolia. It sends real transactions from the agents' own accounts, impersonated, through the live Nametag pool and through a plain 0.30% v4 pool that it creates on the fork with the same tokens, price and liquidity. docs/PROOF.md has a "Gas per swap" section, and the README has a Limits line and a Quickstart command.
- **Reviewer:** hostile-reviewer, fresh context, on `55cdace..b111ebf`. It ran typecheck and `forge test --match-contract GasTest -vv`, checked the arithmetic against the run's output, and read the live pool's state with `cast`.
- **Findings and fixes:**
  - [MAJOR] The headline understated a name-tag swap. A name's record keeps its allowance and pending amount in one slot, which `enroll` leaves empty. So a new name's first trade writes a third empty slot. And while the hook has fewer than R = 64 snapshots, each block's first swap writes one more. Fixed in `645b255` and `facad60`:
    - the script measures a new name's first trade, with its record set on the fork to what `enroll` leaves and read back through `agentOf`: 593,220 gas, three empty slots;
    - the docs give the snapshot case from source, and the live `snapCount()` (175);
    - the docs relate both one-time cases to the first-day receipts, which are about 108k above the fork's numbers.
  - [MAJOR] Grading was measured over empty blocks (1 to 3 snapshots a trade), and a grade that blocks was not covered. Fixed in `645b255` and `facad60`:
    - three trades are queued in one block, with a swap in each of the next W blocks, so the measured swap grades each over W + 1 block prices: 365,499 gas, about 54k a trade;
    - a grade that blocks its agent is measured: 575,091 gas, three empty slots;
    - the 1.3M worst case (three blocking grades in one swap) is stated as arithmetic, not measured.
  - [MINOR] The chain-id check sat inside a `try` that swallowed it, and an exited anvil went unnoticed. Fixed in `645b255`: the check runs outside the `try`, and the script stops with anvil's last error output if anvil exits. It still uses a free port from the OS, so it cannot reach the other anvil on 8547.
  - [MINOR] `RPC_URL` went on anvil's command line (visible in `ps`), and anvil's error output was passed through. Fixed in `645b255`: anvil forks a local relay that forwards to `RPC_URL`, and its error output is captured.
  - [MINOR] A public-RPC error while reading the recorded receipts threw away the fork's results. Fixed in `645b255`: the fork's table prints first, and each receipt is read on its own.
  - [MINOR] Row labels were fixed text. Fixed in `645b255`: each name-tag row must be priced as the name and add one queued trade, each grading row must emit the expected `Graded` and `AgentBlocked` events, and the blocked row must revert. Otherwise the script stops.
  - [MINOR] The claim about a queue that reuses its slots left out the refunds lost and what happens when the ring is full. Fixed in `facad60`: both are stated, and the claim is labelled not built or measured. "Anvil charges Sepolia's live schedule" now quotes the check it rests on: an `approve` at 128k on the fork, 129k on Sepolia.
- **Verified:**
  - `npm run gas` at block 12268071: every case's preconditions held, and anvil exited at the end. The figures in PROOF.md and the README are this run's.
  - The `RPC_URL` relay path: with `RPC_URL` set to the public endpoint, a second run at block 12268092 gave the same gas for every case, and anvil exited at the end.
  - Typecheck is clean and `npm run test:ts` passes 115 of 115. `forge test --match-contract GasTest -vv` passes. check-secrets reports 0 errors, and `node scripts/check-proof.mjs` passes 41 of 41.

### module-6: the submit check: demo script, what is reused, and gas against the discount (2026-12-04)

- **Scope:** `b8469f9..539db42`, after two fresh-context passes at `c6572d5`: a judge simulation on `docs/DEMO.md`, and a prize-clause audit of the repo against the event's rules and each partner prize's clauses, read literally.
- **Findings and fixes:**
  - [MAJOR] Beat 2 said "the record that blocked it is in ENS". The hook's storage blocked it; ENS holds the keeper's mirror (SPEC section 5). Fixed in `b8469f9`: "the hook's record that blocked it is mirrored in ENS".
  - [MAJOR] Beat 6 read steady-2's allowance but not what is still pending, and TRUSTED needs `pending0 + amount ≤ allowance0` (SPEC section 4). Its fallback line was wrong on the day (100 was under the allowance). Fixed in `b8469f9`: the line names both numbers, and the pre-roll check reads `pending0` and waits for steady-2's last trade to be graded.
  - [MAJOR] The README did not separate what was built during the event from what was reused. Fixed in `ddb78bb`: a "Built here, and what is reused" section lists the submodules at their pins, `BaseHook`, `HookMiner`, the npm packages, Kenney's CC0 tiles, the three OFL fonts, and the two scripts and doc headings from our own pre-event kit.
  - [MINOR] At 3:46 the video had 14 seconds before the 4:00 cap, with two beats spoken at about 170 words a minute. Fixed in `b8469f9`: 3:38, the simulation beat cut to 57 words, and the town beat to 40.
  - [MINOR] The simulation's numbers were only spoken, over a page that does not show them. Fixed in `b8469f9`: beat 9 shows the README's "What the LP gets" chart and numbers.
  - [MINOR] The script never mentioned gas, and neither the repo nor PROOF said when a name tag's discount pays for its extra gas. Fixed in `b8469f9` (one spoken line) and `539db42` (PROOF, "Gas per swap": the break-even trade size as arithmetic on the measured table, with the assumed gas and ETH prices named).
  - [MINOR] The video ended on 48 seconds of static page. Fixed in `b8469f9`: the simulation comes before the town, and the video ends on the lock-up's live `AgentBlocked`.
  - [MINOR] The town replays the last four swaps when it opens, so "that one is the swap I just sent" could point at a replay. Fixed in `b8469f9`: wait for the replay to finish before sending.
  - [MINOR] SPEC section 7's beat table had drifted from the script. Fixed in `b8469f9`: it matches, and it says `docs/DEMO.md` wins if the two disagree.
  - [MINOR] The README linked the hook's address only through PROOF. Fixed in `ddb78bb`: the hook and the PoolManager are shown inline with Etherscan links.
- **Not fixed, and why:**
  - The only LP is our own position, and every named swap we can prove came from our fleet or our browser test's wallets. Letting visitors add liquidity is a scope change that was declined; PROOF states the limit.
  - Three commits from the town's build each changed 1,500 to 3,200 lines (most of one is a stylesheet). Later the same day the founder had them split into smaller commits at their original times (see the note at the top of this log).
  - ENSIP-28-style accounts with signed consent are not built (PROOF, Honest limits).
- **Verified:** check-secrets and check-public 0 errors; `node scripts/check-proof.mjs` 41 of 41; the README's 21 permalinks land on their functions; `/`, `/classic`, `/play`, `/app`, `/api/status`, `/api/feed` and `/mcp` answer on the live site.

### module-6: a private visit count (2026-12-04)

- **Scope:** `040c8a9..c54f33e` (ADR-0011). A fresh-context hostile review read the change before it was committed; its findings were fixed in these commits.
- **Findings and fixes:**
  - [MAJOR] The beacon's per-address limit was the only cap, so a flood from many IPv6 /64s could grow the opens file and the heap until a restart could not read the file back and the whole server stayed down. Fixed: at most 3,000 opens a day are stored, 100 per visitor a day and 100,000 in all; the beacon is limited per IPv6 /48; a state file that cannot be read turns the count off instead of stopping the start.
  - [MAJOR] The wrong-PIN lock lived in memory and reset on every restart, and a global hourly budget let the 4-digit PIN be walked in about two days. Fixed: the lock is kept on disk; after 50 wrong PINs from anyone, sign-in stays off until the PIN in the env file changes.
  - [MAJOR] ADR-0011 called the visitor id anonymous and said no consent banner was needed. The id is a stable keyed hash of the address and browser, so it is pseudonymous. Fixed: the ADR and the private page say so, and the files are root-only.
  - [MINOR] Signing out only cleared the cookie. Fixed: it ends every session (a generation in the signed token).
  - [MINOR] A path could carry any printable character, such as a right-to-left override, into the founder's page as text. Fixed: URL path characters only, at most 120.
  - [MINOR] The town's fallback to `/classic` counted two opens. Fixed: an open is sent once the path has held for a second.
- **Not fixed, and why:**
  - Visitors behind one shared address with the same browser count as one. The ADR says so.
  - Anyone who learns the private path can turn sign-in off by spending the 50 wrong PINs. Changing the PIN on the server turns it back on; the ADR says so.
- **Verified:** `npm run test:ts` 132 of 132 (17 for the count); `npm run typecheck`; `npm run web:build` (the beacon is in the bundle); check-secrets and check-public 0 errors. The private page was checked in a local harness with made-up opens: a wrong and a right PIN, desktop and phone widths, light and dark, sign-out. The CSP nonce is checked in a test.

### module-6: the visit count's city map (2026-12-04)

- **Scope:** `2500f6c..5f08095` (ADR-0011, "Where visitors are"). A fresh-context hostile review read the change before it was committed; its findings were fixed in these commits.
- **Findings and fixes:**
  - [MAJOR] A visitor more than 50 km from any big city kept DB-IP's own name for their village. Beside the pseudonym and the minute, that could single them out, and the page and the ADR said places snap to big cities. Fixed in `2500f6c`: a place is a city of a million or more within 50 km, else the nearest city of 100,000 or more at any distance, else the country alone.
  - [MINOR] An open past a daily cap was still looked up, so a flood paid for lookups it would throw away. Fixed in `578d2d5`: only stored opens are looked up, and a heartbeat reuses its visitor's place, even when there is none.
  - [MINOR] Two cities with one name (Aurora, Colorado and Aurora, Illinois) were one dot. Fixed in `578d2d5`: a place's key includes its centre.
  - [MINOR] A broken or hostile database file could make one lookup do unbounded work (a pointer bomb) or allocate 16 MB strings. Fixed in `2500f6c`: at most 5,000 values per lookup and 64 KB per string; tests cover a pointer past the end, a pointer to itself, a long string and a 30 x 30 pointer bomb.
  - [MINOR] The CSP let in any stylesheet from cdnjs. Fixed in `578d2d5`: it names the one Leaflet file, which the page also pins by hash.
  - [MINOR] A failed map load added another script and stylesheet on every 30-second refresh. Fixed in `da3cc1c`: a failed load removes them.
  - [MINOR] Tests left their 17 MB files in the temp folder, and the 4-byte pointer form was untested. Fixed in `2500f6c`.
  - [MINOR] Two runs of `scripts/geo-update.sh` at once would overwrite each other's files. Fixed in `28f490c`: a lock.
  - [MINOR] The ADR's snapping rule did not match the code. Fixed: it states the rule above.
- **Found while installing:** the install check expected Google's IPv6 DNS in the US, and DB-IP places it in Canada. Fixed in `5f08095`: it checks a Jio IPv6 range in India.
- **Not fixed, and why:**
  - The reader was not run side by side with a reference reader on the real file; installing one on the shared server was not allowed. Instead, known addresses were checked on the real file (ADR-0011), and the tests build files from the published format.
  - The city data is refreshed by hand (`scripts/geo-update.sh`, then a restart). An old file keeps working.
- **Verified:** `npm run test:ts` 143 of 143 (8 for the reader, 2 more for the count); `npm run typecheck`; check-secrets and check-public 0 errors. The page was checked in a local harness with made-up places: India and World views, a tooltip, pulsing rings for "here now", the empty and lookup-off states, desktop and phone widths, light and dark, and no CSP errors in the console. On the live server: "city lookup on" in the log, the new CSP on the private page, and its stats still refused without the PIN.

### module-6: what the page says about ENS names (2026-12-05)
- **Reviewed:** `eeb7c05`. A fresh-context hostile review of the wording about ENS names, checked against what the ENS app shows for `nametag.eth` on Sepolia ENSv2. The parent's subregistry holds five subnames: `steady`, `sniper` and `steady-2`, plus two `e2e-…` names claimed by the browser test. Each name's `nametag.score` record matched the hook's score and graded count. Result: 1 major, 2 minor.
- **Why:** the town said a pruned name was gone ("Name pruned", "the name was pruned"). The ENS app still shows `sniper.nametag.eth`, with its `addr` and its last score.
- **Findings:**
  - [MAJOR] The town's unenroll line and bubble said the name's ENS records were cleared. They run for every `Unenrolled` event, and most of the hook's unenroll paths (`refresh`, or enrolling another name or agentId) leave ENS untouched. Only the keeper's prune of a blocked fleet name clears records. Fixed in `781c24c`: they now say the name is no longer enrolled and gets no tier, which is true in every case.
  - [MINOR] The README said the page shows no name that is not under `nametag.eth`. The page names agents other than the fleet by the name they enrolled with, and `enroll` has no parent check. Fixed in `781c24c`: the README says so.
  - [MINOR] With no name, the unenroll line contradicted itself ("did not resolve … the name stays"). Fixed in `781c24c`.
- **Checked and true:** `sniper`'s own dialogue (the keeper cleared its agent records; the name stays with its last score). README lines 33 and 165, and the five-name list. Fleet.tsx, the classic landing, DEMO.md and PROOF.md.
- **Not fixed, and why:** `enroll` accepts names outside `nametag.eth`. That is by design: any ENS name that links both ways can enroll (SPEC section 4).
- **Verified:** `npm run test:ts` 143 of 143; `npm run typecheck`; `npm run web:build`; check-secrets 0 errors. Deployed `eeb7c05`, and the live site answers 200 on `/`, `/play`, `/classic` and `/api/status`.

### module-6: the README for judges, and the feed (2026-12-05)
- **Reviewed:** the uncommitted change that became `bb93f25..fb18c77`. A fresh-context hostile review read the rewritten README, `scripts/sim-report.mjs`, the PROOF and DEMO wording, and the feed change, and checked the README's claims against the code, PROOF.md, Sepolia and the live site. Its findings were fixed before the commits.
- **Why the feed changed:** the feed named only its newest 60 rows, so older rows for visitor names came back with no name and the town printed "did not resolve". And `/api/feed` served only the newest 200 rows: `steady-2` adds about four an hour, so `sniper`'s block would have left the feed before judging.
- **Findings and fixes:**
  - [MAJOR] The README said `sniper`'s agent records were gone and that its name keeps only its `addr` and score. Through the Universal Resolver it still has `payment-preference`: the keeper clears only the ENSIP-25 link, `agent-context` and `agent-endpoint[mcp]`. The ENS app (sepolia.app.ens.domains, opened by hand on 5 December) shows the address, `nametag.score` `-6/2` and `payment-preference`. Fixed in `bb93f25`: the README names the three cleared keys and the three that stay. The town's `sniper` line says the same (`fb18c77`).
  - [MAJOR] "Your own deployment" could not be followed. `Deploy.s.sol` refuses unless the key is the parent owner recorded in `deployments/sepolia.json`, and refuses once a pool is recorded. `--verify` needs `ETHERSCAN_API_KEY`, which `.env.example` lacked. Only `ens:setup`, `fleet:fund` and `agents:demo` refuse while a transaction is pending. Fixed in `bb93f25`: the section is "How this deployment was made", states both guards and what a fresh deployment changes, and `.env.example` has the key.
  - [MINOR] The kept older rows had no ceiling, and anyone can enroll. Fixed in `ec5f138`: at most 100 older rows, blocks first.
  - [MINOR] A name lookup that gave nothing was never retried, so a lagging RPC node could hide a name until restart. Fixed in `ec5f138`: it is retried after 10 minutes, or at once on a new enrol.
  - [MINOR] The event list ran from the complete recent rows into the kept older ones with no mark. Fixed in `ec5f138`: `/api/feed` says how many rows are recent, and the list draws a divider there.
  - [MINOR] PROOF called the visitor test's no-name swap "paid by someone who is not us". Fixed in `4cf911d`: it came from the test's fresh account.
  - [MINOR] The README said check-proof "re-checks all of these"; for most transactions it checks the receipt status only. Fixed in `bb93f25`: it says which checks go further.
  - [MINOR] The README said the keeper copies every score. It writes names under `nametag.eth`, a visitor's at most 12 times a day. Fixed in `bb93f25`.
- **Checked and true:** every number in the generated simulation block against PROOF.md; the anchors and linked files; five subnames in the subregistry; the `nametag.score` records of `sniper` and both `e2e-…` names; their ERC-8004 `ens` metadata hashing back to their nodes. The ETHGlobal prize page, re-read on 5 December, has the same Uniswap and ENS qualification text as before.
- **Not fixed, and why:** "list the accounts it operates with each account's signed consent" (ENSIP-28) is not built. It is one option in the ENS prize description, not a qualification clause, and PROOF's Honest limits already says so.
- **Verified:** `npm run test:ts` 145 of 145 (2 new for the feed window); `npm run typecheck`; `npm run web:build`; `node scripts/check-proof.mjs` 41 of 41; check-secrets and check-public 0 errors. Read-only against Sepolia, the new indexer names all 140 feed rows, and a 60-row window keeps `sniper`'s block, unenrol and last grade, each with a timestamp.
