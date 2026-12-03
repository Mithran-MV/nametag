# Proof

Everything a judge needs to verify the claims in under a minute. Run `node scripts/check-proof.mjs` to re-check against the live chain.

## Try it
## Deployed
| Network | Contract | Address | Verified |
|---|---|---|---|
| Sepolia | `NametagHook` (address mined for its three permission flags) | [0x6c41cEF8…E0C0](https://sepolia.etherscan.io/address/0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0#code) | Etherscan, and [Sourcify](https://sourcify.dev/server/v2/contract/11155111/0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0) exact match |
| Sepolia | ntUSD test token (6 decimals), token0 | [0xa3207140…2941](https://sepolia.etherscan.io/address/0xa32071409e8874dB0C1116a4eD69666e03a42941#code) | Etherscan and Sourcify |
| Sepolia | ntETH test token (18 decimals), token1 | [0xFA839228…2762](https://sepolia.etherscan.io/address/0xFA8392285be9eE5cBC0EbB1Ef227216CeE0e2762#code) | Etherscan and Sourcify |

Deploy transactions (`script/Deploy.s.sol`; each receipt has status 1, checked with `cast receipt`):
- hook deployed through the CREATE2 deployer proxy, block 12265066: [0x693207cb…](https://sepolia.etherscan.io/tx/0x693207cb283ad94b85599b947eeedf51515b51f0cb55a4dd5ee90b5d74fefe45)
- pool initialised at 1 ntETH = 2,000 ntUSD and seeded with full-range liquidity (about 2,000,000 ntUSD and 1,000 ntETH, PositionManager token 42900), in one multicall, block 12265072: [0x77220b8c…](https://sepolia.etherscan.io/tx/0x77220b8cea1d24fdc087f31c834e10c58dea5679c7423660b9719fa139498524)
- To check the pool with no keys: `cast call <StateView> 'getLiquidity(bytes32)(uint128)' <poolId>`, with both values in `deployments/sepolia.json`, returns 44721359549995793.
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
