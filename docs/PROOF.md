# Proof

Everything a judge needs to verify the claims in under a minute. Run `node scripts/check-proof.mjs` to re-check against the live chain.

## Try it
## Deployed
| Network | Contract | Address | Verified |
|---|---|---|---|
| Sepolia | `NametagHook` (address mined for its three permission flags) | [0x6c41cEF8…E0C0](https://sepolia.etherscan.io/address/0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0#code) | Etherscan, and [Sourcify](https://sourcify.dev/server/v2/contract/11155111/0x6c41cEF8c9a281898dea8a890d94E3B6C3c3E0C0) `match` (not `exact_match`: the build leaves out the metadata hash) |
| Sepolia | ntUSD test token (6 decimals), token0 | [0xa3207140…2941](https://sepolia.etherscan.io/address/0xa32071409e8874dB0C1116a4eD69666e03a42941#code) | Etherscan and Sourcify |
| Sepolia | ntETH test token (18 decimals), token1 | [0xFA839228…2762](https://sepolia.etherscan.io/address/0xFA8392285be9eE5cBC0EbB1Ef227216CeE0e2762#code) | Etherscan and Sourcify |

Deploy transactions (`script/Deploy.s.sol`; each receipt has status 1, checked with `cast receipt`):
- hook deployed through the CREATE2 deployer proxy, block 12265066: [0x693207cb…](https://sepolia.etherscan.io/tx/0x693207cb283ad94b85599b947eeedf51515b51f0cb55a4dd5ee90b5d74fefe45)
- pool initialised at 1 ntETH = 2,000 ntUSD and seeded with full-range liquidity (about 2,000,000 ntUSD and 1,000 ntETH, PositionManager token 42900), in one multicall, block 12265072: [0x77220b8c…](https://sepolia.etherscan.io/tx/0x77220b8cea1d24fdc087f31c834e10c58dea5679c7423660b9719fa139498524)
- To check the pool with no keys: `cast call <StateView> 'getLiquidity(bytes32)(uint128)' <poolId>`, with both values in `deployments/sepolia.json`, returns 44721359549995793.
- Forge's record of the real deploy is `broadcast/Deploy.s.sol/11155111/run-1796328138303.json` (the same as `run-latest.json`). `run-1796327959904.json` beside it is a local-fork rehearsal, filed under Sepolia's chain id by mistake: its receipts are not on Sepolia. The deploy script now refuses to broadcast to a fork like that.
## It moves value
One scripted run on Sepolia (`npm run agents:demo`, with `npm run keeper` running), recorded in [deployments/sepolia-demo.json](../deployments/sepolia-demo.json). Each swap is a real transaction from the agent's own account through PoolSwapTest. The tier and fee come from the hook's `SwapPriced` event. The LP fee is the input amount times that fee, read from PoolManager's `Swap` event in the same receipt. Each receipt has status 1.

| Tier | Swap | Fee charged | LP fee earned |
|---|---|---|---|
| ANON (no identity) | `anon` sells 150 ntUSD: [0xe866babd…](https://sepolia.etherscan.io/tx/0xe866babd9c785010d5b36fcfb61b89aa42df86f0af50ec5b762842ab101bdf0b) | 10,000 (1.00%) | 1.5 ntUSD |
| PROBATION (enrolled, fewer than 5 grades) | `steady` sells 200 ntUSD: [0xfeb46267…](https://sepolia.etherscan.io/tx/0xfeb4626799dd760ce8d224d55bf37d4930bcbbea5c9f9929a9766c456484bee4) | 3,000 (0.30%) | 0.6 ntUSD |
| VERIFIED (5+ grades, trade above its allowance) | `steady` sells 300 ntUSD: [0x184b3fbc…](https://sepolia.etherscan.io/tx/0x184b3fbc729c0ce33458daabaaf347e17891648d4a568a5a17345536da48eef9) | 3,000 (0.30%) | 0.9 ntUSD |
| TRUSTED (5+ grades, score 5, trade inside its 100 ntUSD allowance) | `steady` buys 50 ntUSD: [0x57b675a2…](https://sepolia.etherscan.io/tx/0x57b675a253e09522aca0476543d7f5ab7dc1288fb8df3a7fb760f3c1540e8487) | 500 (0.05%) | 0.000013 ntETH |

Over the whole run, the pool's fee growth grew by 209.067945 ntUSD and 0.10023806 ntETH of fees for its LPs (`getFeeGrowthGlobals` times liquidity, before and after). Most of it is the 1.00% that `mover`'s anonymous 2% price moves paid.

`steady` reached TRUSTED with five benign grades. Three came from a first run that stopped after two of its swaps ran out of gas (docs/PROBLEM_LOG.md), and two from the run's PROBATION trades above. Its TRUSTED and VERIFIED swaps were then graded benign too, so its record reads `7/7`. Its first-run PROBATION swaps were [0xe370b3ab…](https://sepolia.etherscan.io/tx/0xe370b3ab09941fe7406516d54f1cbddea50539171c03898bff3152c56cb875d8), [0xa144633e…](https://sepolia.etherscan.io/tx/0xa144633e59b6535e0a95d12c388e0fd0127e10e9c54207336e50067d5b18eca5) and [0x58bd2cd9…](https://sepolia.etherscan.io/tx/0x58bd2cd9108dd4822463447c2407f0f6b901da99d6e7812bc5fb59f1fd99cae7).

Both fleet agents enrolled themselves on the deployed hook, each from its own account: `steady` [0x8f67ee78…](https://sepolia.etherscan.io/tx/0x8f67ee78c8c94917e12c21d797486c2665f8647b9d8bbef1f4595a6e042d78bd) (block 12265137) and `sniper` [0x02f0d300…](https://sepolia.etherscan.io/tx/0x02f0d300fca52674f59a1c0d12c8372a4f841b45ce82d3c0e152b2ea17e65f47) (block 12265138).
## Refusal
`sniper.nametag.eth` (ERC-8004 agent 11550) traded one block ahead of `mover`'s scripted 2% price moves, twice:
- sells ntUSD: [0x6ffd1076…](https://sepolia.etherscan.io/tx/0x6ffd1076a1fdc247e0b6aab09b3f50f5f263ffc40950447ed78479d70b972956); `mover` then moves the price down: [0xffae23e8…](https://sepolia.etherscan.io/tx/0xffae23e87811b32b634e6f9a86f78f89172023da38376403facc2542d2b797fc)
- buys ntUSD: [0x015c7866…](https://sepolia.etherscan.io/tx/0x015c7866d354de2582cfcf0f5bb6fdb106eb176896ef02c30b5fbb6846ef55ea); `mover` then moves the price up: [0x4434b81c…](https://sepolia.etherscan.io/tx/0x4434b81c0aff325a17f38e9335023ea44dff125a241a6045e61c1982f48b0cb9)

Both trades graded toxic, taking its score from 0 to −3 and then −6, the floor. The keeper's `checkpoint` that graded the second one emitted `AgentBlocked`: [0xc0057726…](https://sepolia.etherscan.io/tx/0xc005772627cdf6fe310f454f38d2438fbc744837288baa632683c6c88d721d4e) (block 12265193).

`sniper` then swapped as itself again, and the hook refused it on chain: [0x361afef5…](https://sepolia.etherscan.io/tx/0x361afef51c87f3ea04bb49e842b4114d50706de093a135f52518e1e28b7a9aa8) (block 12265195, status 0). Replaying that call at the previous block returns `WrappedError(hook, beforeSwap, AgentBlocked(0x81f860be…b022), HookCallFailed())`, the hook's `AgentBlocked(node)` for `namehash("sniper.nametag.eth")` inside v4's wrapper.

The refusal holds after the name is pruned. A dry-run of the same swap (`eth_call`, no transaction), sent after `refresh` had unenrolled `sniper`, still returns `AgentBlocked`: a blocked record keeps applying to its own account whenever it names itself. The same account can still swap without a name, as anyone can, at the anonymous 1.00% fee (Honest limits).
## Per partner
### ENS and ERC-8004 (identity, module 2)
Each of these transactions succeeded on Sepolia. Each was checked with `cast receipt <hash> status`, which returned true.
- `nametag.eth` registered through the ENSv2 ETHRegistrar, block 12264820: [0x65b2460e…](https://sepolia.etherscan.io/tx/0x65b2460eb8b2f4027021de0cb01519f8d6e0d17ceae7316d948701c3f9ecf5be)
- `steady` registered its own ERC-8004 entry (agent 11532), block 12264828: [0xd768475c…](https://sepolia.etherscan.io/tx/0xd768475c7aef1db6f9d8d7df08696aa0f1701f032ef0f7b2b92a09c08d56cb76)
- `steady.nametag.eth` created as a subname token in our UserRegistry, block 12264829: [0xcc359a4f…](https://sepolia.etherscan.io/tx/0xcc359a4f4e0d5b8f3232c674409224e358874ef405edd538058d4004e41344ac)
- its records set (addr, ENSIP-25 link, agent-context, agent-endpoint), block 12264830: [0x0deac5f8…](https://sepolia.etherscan.io/tx/0x0deac5f870cb5a6f6bc2e0176db816505bc6d741e1283e452bb5ee6adf2e846f)
- To check it yourself, with no keys: `forge test --match-path 'test/fork/*'` forks the latest Sepolia block. It runs the real `enroll` on `steady.nametag.eth`, then breaks each link one at a time and checks that each break gives its named error. It also checks that a third party cannot enroll the account, even with every link set up.
### ENS: the score in the agent's record (module 3)
The keeper signs with its own key, never the deployer's. It holds the `setText` role for `nametag.score`, `agent-context` and each fleet agent's ENSIP-25 key, and nothing else. It got them through four setter grants in blocks 12265097 to 12265100; the first is [0xeb4263d5…](https://sepolia.etherscan.io/tx/0xeb4263d53db2cfca4575a0eb8fe3f6fc94d021f92b3de7175977dae8b204afbb). On each `Graded` event it writes `nametag.score = "<score>/<graded>"`:
- `steady.nametag.eth` → `7/7`: [0xaf45514e…](https://sepolia.etherscan.io/tx/0xaf45514ef4ea0ade9ee0ba904a685783f36c115543a3c501e55556d798503d95) (block 12265182)
- `sniper.nametag.eth` → `-3/1`: [0xb456aee1…](https://sepolia.etherscan.io/tx/0xb456aee1de1dd2f45678947f54bf9015888c32bb90e0dbba8222183ce70f8e99), then `-6/2`: [0x38deb10d…](https://sepolia.etherscan.io/tx/0x38deb10d6fb1b929015170ba8b356f0eb9059e35dff6c9d7b57be96288f8e453) (block 12265195)

On `AgentBlocked` it pruned `sniper.nametag.eth`:
- it cleared the ENSIP-25 link: [0xdffe311b…](https://sepolia.etherscan.io/tx/0xdffe311b8ce1d416a3456026a2f097e3c99cf0878491a1307767611b7c43924c)
- it cleared `agent-context`: [0x4a889314…](https://sepolia.etherscan.io/tx/0x4a8893142719d0f0b202d7866a295fe07edfa990349ddc8bb5d8be23c4ee7975)
- it called `refresh`, which unenrolled the name: [0x1396772f…](https://sepolia.etherscan.io/tx/0x1396772f7f33c5be99fb32d2093af79de3f897754cd5fe4b1fd2ee180e3920ae)

Read back through the Universal Resolver after the run: `steady` `nametag.score` = `7/7`, with `agent-context` naming the pool and the hook, and `payment-preference` = ntUSD's ERC-7930 address. `sniper` reads `-6/2` with `agent-context` empty.
## Numbers
## Honest limits
These are the hook's known limits after the module 1 review. SPEC.md section 5 has the details; docs/decisions/ADR-0002 has the reasons.
- **Testnet economics.** On Sepolia, holding the pool price away from fair value to make an honest agent look toxic is cheap. The demo shows the mechanism, not its economic security.
- **The score counts trades.** An agent can reach the good-score threshold with many minimum-size benign trades. The TRUSTED allowance grows with benign volume, so that buys only a small cheap-fee allowance.
- **Identity rotation.** A brand-new identity (new name, account and agentId) starts at PROBATION (0.30%), not 0.05%. Changing only one or two parts keeps a negative score.
- **The amount0 estimate.** For swaps that name a token1 amount, the tier check uses an estimate at the block-open price, so one trade can overshoot the remaining allowance. Trades below the grading minimum pay the anonymous fee.
- **Expiry.** An entry left ungraded for more than `R` touched blocks expires. It loses the agent its allowance but does not move its score.
- **Strict grading.** Any price in the window beyond the threshold marks a trade toxic, so noise can mark an honest trade toxic. The simulation (module 5) reports how often.
- **Gas.** Measured in Foundry against a plain 0.30% pool, the hook adds about 16k to 43k gas to an anonymous swap, 128k to an identity swap (which is queued), and 140k to a swap that grades three trades (`forge test --match-contract GasTest -vv`). Sepolia's current gas schedule charges about three times more for state writes, so the receipts above are higher: an anonymous swap used 311k to 504k gas, an identity swap 467k to 775k, `enroll` 1.1M to 1.2M and a `checkpoint` that records a price about 176k (ADR-0004).
- **The keeper's roles cover every name under `nametag.eth`.** ENSv2 grants a record setter per key, across all names on a resolver, not per name. The keeper key can write `nametag.score`, `agent-context` and the fleet's ENSIP-25 keys on any of our names. It cannot touch the hook's scores or blocks (SPEC section 5).
- **The deploy approvals stay open.** `script/Deploy.s.sol` approved Permit2 and the PositionManager without limit, for the deployer's own test tokens, and that approval remains. The script ran once and refuses to run again, so it stays as it ran.
- **A blocked agent can still trade anonymously.** The block refuses swaps that name the blocked agent. Its account can still send a swap with empty `hookData`, which the hook prices like any stranger's: ANON, 1.00%, with no record kept (SPEC section 4: no name means anonymous). The block takes away the identity's cheaper fees and its standing, not access to a permissionless pool.
- **The fleet does not regrow yet.** SPEC section 3 has the keeper replace a blocked fleet agent with a clone of the best-graded one (`steady-2`). Module 3 prunes `sniper` but does not spawn the clone; that comes with the keeper and agent runner on the server in module 4.
- **The scripted flow.** `mover` is a labelled stand-in for an informed price move, and `sniper` knows its schedule. The demo shows the mechanism catching flow that trades ahead of moves, not a live arbitrageur.
