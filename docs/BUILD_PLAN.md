# Build plan

One module at a time. A module is done when its checks pass, it is committed and pushed, it has had an independent review against SPEC.md (logged in docs/REVIEWS.md), and docs/HANDOFF.md is updated.

| # | Module | SPEC sections | Done when (checks that run) | Can run in parallel with |
|---|---|---|---|---|
| 0 | Repo, toolchain, CI | — | `node scripts/check-secrets.mjs` and CI green | — |
| 1 | Contracts: core loop + refusal path | §1 §2 §3 §4 | `forge test` incl. must-revert tests; deployed and verified on testnet | — |
| 2 | Partner integration (the primitive at the centre) | §1 §3 | one real testnet tx where the partner's output decides or moves value | — |
| 3 | Off-chain service / agent | §3 §4 | integration test against the deployed contract | 4 |
| 4 | UI / device | §3 §7 | demo path runs end to end; browser test of the demo path | 3 |
| 5 | Proof + demo | §5 §7 | docs/PROOF.md complete; `node scripts/check-proof.mjs` passes | — |

Midpoint check after module 2: the core loop runs end to end with a real transaction. No polish before it does.

## Fallbacks

Only other *real* implementations (another RPC, another facilitator, another chain the partner supports). Never a mock.
