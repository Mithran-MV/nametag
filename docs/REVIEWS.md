# Review log

Every finished module gets an independent, fresh-context review of its diff against SPEC.md. Findings tagged CRITICAL / MAJOR were fixed before moving on; the rest are listed with the reason.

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
