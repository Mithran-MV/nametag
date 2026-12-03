# Proof

Everything a judge needs to verify the claims in under a minute. Run `node scripts/check-proof.mjs` to re-check against the live chain.

## Try it
## Deployed
| Network | Contract | Address | Verified |
|---|---|---|---|
## It moves value
## Refusal
## Per partner
## Numbers
## Honest limits
These are the hook's known limits after the module 1 review. SPEC.md section 5 has the details; docs/decisions/ADR-0002 has the reasons.
- **Testnet economics.** On Sepolia, holding the pool price away from fair value to make an honest agent look toxic is cheap. The demo shows the mechanism, not its economic security.
- **The score counts trades.** An agent can reach the good-score threshold with many minimum-size benign trades. The TRUSTED allowance grows with benign volume, so that buys only a small cheap-fee allowance.
- **Identity rotation.** A brand-new identity (new name, account and agentId) starts at PROBATION (0.30%), not 0.05%. Changing only one or two parts keeps a negative score.
- **The amount0 estimate.** For swaps that name a token1 amount, the tier check uses an estimate at the block-open price, so one trade can overshoot the remaining allowance. Trades below the grading minimum pay the anonymous fee.
- **Expiry.** An entry left ungraded for more than `R` touched blocks expires. It loses the agent its allowance but does not move its score.
- **Strict grading.** Any price in the window beyond the threshold marks a trade toxic, so noise can mark an honest trade toxic. The simulation (module 5) reports how often.
- **Gas.** Measured in Foundry against a plain 0.30% pool, the hook adds about 16k to 43k gas to an anonymous swap, 128k to an identity swap (which is queued), and 140k to a swap that grades three trades (`forge test --match-contract GasTest -vv`).
