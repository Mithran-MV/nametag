# ADR-0002: How the hook answers the module 1 review
Status: accepted (on autopilot) · Date: 2026-12-04 00:12 IST · Decided by: agent, under the founder's standing autopilot approval of 2026-12-04
Source: the independent review of commits 3149867..62ef822 (docs/REVIEWS.md); SPEC.md sections 3, 4 and 5

## Decision
Fix the five ways the review found to escape or fake a grade, each test first in its own commit, and write the rest down as limits:
1. Trades below `minAmount0` token0 are never queued or graded (ea8c681); item 7 later priced them `ANON`.
2. `checkpoint()` grades up to `K` like a swap, and an entry that expires ungraded claws back `C × amount0` of allowance, with no score change (930cdba).
3. A blocked record is refused with `AgentBlocked` even after its node is unenrolled, and `quote` says `BLOCKED` (8fa6f28).
4. A negative score follows the node, the account and the agentId into any record enrolled under them, and moving to another record reverts `TradesPending()` while the old one has trades queued (fb3bd53).
5. The constructor also rejects a 100% fee, fees out of order and `GOOD <= FLOOR` (79f65e1).

A second review of those fixes found two more gaps, fixed the same way:
6. Each agentId has at most one enrolled record, as each node and account already did, and enrolling reverts `PreviouslyBlocked()` if a record it would inherit from is blocked through any part (edf191d).
7. A trade too small to grade (estimated amount0 below `minAmount0`) is priced `ANON`, so the identity discount applies only to graded trades (584dcdd).

## Why
- 1: rounding gives a tiny trade an execution price far from the pool's, so it always graded benign. An agent could offset every toxic grade with dust and never be blocked (`test_dustCannotOffsetToxicGrades`).
- 2: in a quiet pool nobody swaps, so windows never closed and a toxic trade could wait in the queue until it expired. Flooding the queue had the same effect. Grading on `checkpoint` closes the quiet-pool gap. The clawback means letting a trade expire still costs the agent its TRUSTED allowance.
- 3: module 2's `refresh` unenrolls a node whose name stops resolving. Before the fix, that turned a blocked agent's refusal into an `ANON` price.
- 4: re-enrolling with a new agentId or account, or moving the account to a new node, started a fresh record at score 0. Without the `TradesPending` rule, an agent could also move just before a toxic grade landed, leaving the penalty on a record it no longer uses.
- 5: v4 reverts exact-output swaps at a 100% fee, and a tier order that charges better standing more, or trusts an agent at the block line, is a deploy mistake the contract can refuse.
- 6: with two enrolled records on one agentId, a toxic grade on the older one was invisible to a third record enrolled under that agentId, and a record blocked only through its agentId let its account start over at score 0.
- 7: trades below `minAmount0` are never graded. At the 0.30% identity fee, a toxic agent could split its flow into such trades and never be penalised.

Options not taken:
- Grading by volume instead of count. It would fix score farming at its root, but it changes the score scale the ENS mirror and the demo use. The allowance is already volume-weighted, which caps what farming buys, so this is written as a limit instead.
- Grading only on the closing price instead of any window price. It lowers false-toxic grades from noise, but lets a move that reverses inside the window go unseen. Module 5's simulation measures the false-toxic rate; the rule stays until then.

## Consequences
- SPEC.md sections 3, 4 and 5 were updated in the same commits as the code.
- Module 2's public `enroll` inherits all of this through `_enroll`. It must also take the lock, re-check blocks after its external calls, and refuse rather than displace the current node when the caller is not the account.
- The keeper (module 4) should mirror the score after `Enrolled` too, since an enrolment can lower a record's score without a `Graded` event.
- Limits written in SPEC.md section 5 and docs/PROOF.md: count-based score farming at minimum size, cheap price manipulation on a testnet, the amount0 estimate for token1-specified swaps, the expiry residual, and the any-window-price rule.
