# Proof

Everything a judge needs to verify the claims in under a minute. Run `node scripts/check-proof.mjs` to re-check against the live chain.

## Try it
## Deployed
| Network | Contract | Address | Verified |
|---|---|---|---|
## It moves value
## Refusal
## Per partner
### ENS and ERC-8004 (identity, module 2)
Each of these transactions succeeded on Sepolia. Each was checked with `cast receipt <hash> status`, which returned true.
- `nametag.eth` registered through the ENSv2 ETHRegistrar, block 12264820: [0x65b2460e…](https://sepolia.etherscan.io/tx/0x65b2460eb8b2f4027021de0cb01519f8d6e0d17ceae7316d948701c3f9ecf5be)
- `steady` registered its own ERC-8004 entry (agent 11532), block 12264828: [0xd768475c…](https://sepolia.etherscan.io/tx/0xd768475c7aef1db6f9d8d7df08696aa0f1701f032ef0f7b2b92a09c08d56cb76)
- `steady.nametag.eth` created as a subname token in our UserRegistry, block 12264829: [0xcc359a4f…](https://sepolia.etherscan.io/tx/0xcc359a4f4e0d5b8f3232c674409224e358874ef405edd538058d4004e41344ac)
- its records set (addr, ENSIP-25 link, agent-context, agent-endpoint), block 12264830: [0x0deac5f8…](https://sepolia.etherscan.io/tx/0x0deac5f870cb5a6f6bc2e0176db816505bc6d741e1283e452bb5ee6adf2e846f)
- To check it yourself, with no keys: `forge test --match-path 'test/fork/*'` forks the latest Sepolia block. It runs the real `enroll` on `steady.nametag.eth`, then breaks each link one at a time and checks that each break gives its named error. It also checks that a third party cannot enroll the account, even with every link set up.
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
