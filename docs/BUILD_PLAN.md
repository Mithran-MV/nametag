# Build plan

One module at a time. A module is done when its checks pass, it is committed and pushed, it has had an independent review against SPEC.md (logged in docs/REVIEWS.md), and docs/HANDOFF.md is updated.

Times are IST. Submission target: Sun Dec 6, 18:00. Languages per component: SPEC section 3 and ADR-0001.

| # | Module | SPEC sections | Done when (checks that run) | Can run in parallel with |
|---|---|---|---|---|
| 0 | Repo, planning docs, guards | all (drafted) | `node scripts/check-secrets.mjs` passes; the public-repo check passes on push; SPEC v0.2 reviewed | — |
| 1 | Solidity, Foundry. `NametagHook` core and `TestToken`, test first: block-open snapshots, submitter binding, tiers, markout grading, allowance and clawback, permanent blocks, single-pool binding, transient lock | §1 §2 §3 §4 | `forge test` green, including must-revert tests for `AgentBlocked`, `PreviouslyBlocked`, `WrongPool` and `Locked`, and the swap-that-blocks-itself case priced `ANON` | — |
| 2 | Solidity fork tests, plus TypeScript ENS setup scripts. Identity: `enroll` and `refresh` against ENSv2 and ERC-8004 on a Sepolia fork; parent `.eth` name chosen and registered; one agent subname with its records and a two-way ERC-8004 link | §3 §4 | fork test enrolls a real Sepolia name; each enroll error reverts with its named error; the subname resolves on Sepolia | — |
| 3 | Foundry deploy scripts, plus TypeScript agent runner and keeper. Sepolia deploy: mined hook address, pool, seeded LP position, fleet agents, keeper | §3 §6 | hook source verified; on Sepolia, one swap at each fee tier and one `AgentBlocked` revert, with tx links in docs/PROOF.md; keeper writes `nametag.score` to the agent's ENS record | — |
| 4 | TypeScript (Vite, React, Node). Live page and MCP endpoint: name lookup, swap feed, no-wallet demo swaps and refusal check, visitor faucet, anon swap, subname claim, `get_agent` and `quote_fee`; the keeper and agent runner on the server, including the fleet regrown from its best-graded agent after a block (SPEC §3) | §3 §7 | from a fresh browser with no wallet, the live link shows the feed and a demo swap lands on Sepolia; a browser test runs the visitor path end to end; MCP tools answer with on-chain values; after a fleet agent is blocked, its clone (`steady-2`) enrolls from its own account at PROBATION | 5 |
| 5 | Solidity, Foundry. Simulation and proof: the same flow through a static 0.30% pool and the Nametag pool | §4 §5 §7 | numbers reproduce from one script; docs/PROOF.md complete; `node scripts/check-proof.mjs` passes | 4 |
| 6 | README, partner feedback, demo script and video, submission | all | README Quickstart runs from a clean clone; the live link works from a fresh browser with no wallet; the video passes the checks in docs/DEMO.md (3:30–3:50, 1080p, voice only); the repo is public; the submission form is complete; the public-repo check passes | — |

**Midpoint check (Sat Dec 5):** module 3 done. The core loop runs end to end on Sepolia with real transactions: a fee charged by tier and a refusal. No polish before it does. If module 3 is not done by then, cut in the order in SPEC section 3, "Cut".

## Fallbacks

Only other *real* implementations. Never a mock.

- **RPC:** another free public Sepolia endpoint.
- **Parent name:** if the first choice is taken, another available `.eth` label on Sepolia ENSv2.
- **Router:** if the allowlisted router path fails, agents swap through a router that is not on the allowlist, and the submitter is then `tx.origin` (SPEC section 4).
- **Funds:** testnet faucets that need no mainnet balance. If a step would cost money, or needs a card even for a free trial, stop and ask. Do not work around it.
