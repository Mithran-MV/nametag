# Proof

Everything a judge needs to verify the claims in under a minute. Run `node scripts/check-proof.mjs` to re-check against the live chain.

## Try it
**[nametag.hacklabs.in](https://nametag.hacklabs.in)**, from any browser, no wallet needed. Every number about the pool, the agents and their fees is read from Sepolia through the page's server; only the usage-limit counters are the server's own.
- Press "Swap with no name" or "Swap as steady.nametag.eth". The server sends a real 100 ntUSD swap from that demo agent's own account, and the receipt shows the tier and fee the hook charged, with the transaction link.
- The feed lists each swap the hook priced, each grade and each block, from the hook's events.
- "A blocked agent cannot swap" runs a dry-run swap as `sniper.nametag.eth` (`eth_call`, nothing sent) and shows the `AgentBlocked` revert next to the recorded refused transaction.
- Look up any name for its ENS records, its hook record and the fee it would pay now.
- With a browser wallet on Sepolia, claim test tokens (and a small gas drip if the account is empty), then swap from your own account.
- Agents can ask the same questions over MCP:

```bash
curl -s https://nametag.hacklabs.in/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"quote_fee","arguments":{"name":"steady.nametag.eth","amount0":"100000000"}}}'
```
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
## The live page (module 4)
Run on 2026-12-04 by the browser test (`NAMETAG_URL=https://nametag.hacklabs.in npm run test:e2e`, 2 passed), against the live page. Each receipt has status 1.
- No wallet: the "Swap with no name" button sent `anon`'s 100 ntUSD swap from the server: [0x7793c294…](https://sepolia.etherscan.io/tx/0x7793c2949c166cbde2c7dab66ccbb0c7725f0c0e9677d6a73d239e44ffb8bdcd) (block 12265567). ANON, fee 10,000 (1.00%), so 1 ntUSD went to the LPs.
- A visitor's own wallet, a fresh account the test created ([0xDc4B…f7d4](https://sepolia.etherscan.io/address/0xDc4B147edB9001bDd7a7df39314D5EfC7Ee2f7d4)). The page's faucet minted it 1,000 ntUSD ([0x56cbe58b…](https://sepolia.etherscan.io/tx/0x56cbe58bf5fd405da8e95dbfb27cf47655bbf19d48176ad30acc5b3797e21734)) and 1 ntETH ([0x0acf6fe7…](https://sepolia.etherscan.io/tx/0x0acf6fe7982d54324a40b5dbd23d8fbaec4722cfb08a089757964d10d00781b8)), and sent it 0.003 Sepolia ETH for gas ([0xff652ebd…](https://sepolia.etherscan.io/tx/0xff652ebde1bb59d36aa464390431c9820d25d228525d975998463a341ad10ffe)). The visitor then swapped 100 ntUSD from its own account with no name: [0xd220780f…](https://sepolia.etherscan.io/tx/0xd220780faa4247994fadc879b7a6db851d0dd1f93a299ca0228ee2af4b886b85) (block 12265572). ANON, 1.00%, so 1 ntUSD to the LPs, paid by someone who is not us.
- MCP: `quote_fee` for `steady-2.nametag.eth` and 100 ntUSD answers `PROBATION`, 3,000 (0.30%), the same as the hook's `quote()`. `get_agent` returns the ENS records next to the hook's record, so `nametag.score` can be checked against the hook's `score/graded`.

A visitor's own name, from the second live run of the browser test (at c5adedd, 2 passed in 3.4 minutes). The test's fresh account [0xaEB1…A2e2](https://sepolia.etherscan.io/address/0xaEB15B35E9725D57f9E6826C412e7888863FA2e2) took test tokens and swapped with no name ([0x9b7cacbc…](https://sepolia.etherscan.io/tx/0x9b7cacbc9ee2ac15193fe0036a52aa63a5dfb1c142cd70e0b1230d589dc77e5e), ANON 1.00%). Then it claimed `e2e-aeb15b35.nametag.eth`, signing the claim in its wallet:
1. The page's wallet created the visitor's resolver, [0xF267…4cac](https://sepolia.etherscan.io/address/0xF2679ED88D47323c45aE8d1D24EB940987fe4cac), with its first records seeded: [0x812d78d4…](https://sepolia.etherscan.io/tx/0x812d78d4e306a909e468052cb4d1b709727758195040f6582f8a841631d2030a) (2,502,019 gas).
2. The page's wallet registered the label to the visitor on that resolver: [0xf1197500…](https://sepolia.etherscan.io/tx/0xf11975001d8f207253b39ac567384665092f8ad08f82f1bb16752e42c6994fe0) (608,791 gas).
3. The visitor's wallet registered ERC-8004 agent 11559 with `ens` metadata: [0xd5604ea5…](https://sepolia.etherscan.io/tx/0xd5604ea53b9156e84d519f7e67220d16a9159520c9117c9edd7c06b51dbc660f).
4. The visitor's wallet wrote the ENSIP-25 link on its own resolver: [0x7c65c38d…](https://sepolia.etherscan.io/tx/0x7c65c38d177bda1d2c528fc13e7dd79594eca31be1f78b28659399131f0d64ee).
5. The visitor's wallet enrolled: [0x212394f0…](https://sepolia.etherscan.io/tx/0x212394f085a86d6067b194f649c9e84d85e1d1a074bf81fb15081112f0de4d08) (1,127,790 gas).
6. It swapped 100 ntUSD under its name: [0xcc90f56e…](https://sepolia.etherscan.io/tx/0xcc90f56edae34473382549e2fb5337a84d46fb538d7311d06524875c6157fb12) (block 12265726). The hook priced it PROBATION, fee 3,000 (0.30%), for the visitor's name node, so 0.30 ntUSD went to the LPs, paid by an identity that is not ours.
7. The trade graded benign, and the keeper mirrored `1/1` into the name's `nametag.score` on the visitor's own resolver: [0x8e573268…](https://sepolia.etherscan.io/tx/0x8e573268c474aa5769fe439512ca2c6f904c4c46747a6615428826a1f1662849) (block 12265734, 152,005 gas). The keeper wrote it only after checking that the name points at the resolver the page made for its owner and that the resolver still runs the ENS implementation.

`agentOf` for the name now reads enrolled, account 0xaEB1…A2e2, agent 11559.

The same test passed again (2 passed, 2.7 minutes) against the server with the review's fixes (b375763): a no-wallet demo swap [0x22d7f1af…](https://sepolia.etherscan.io/tx/0x22d7f1af3f87b3983275b536ed141db834f84f9978a701bd1deb276fc64f7e40), and a second fresh visitor [0xD260…80E4](https://sepolia.etherscan.io/address/0xD26055975cb842CcB21775AF521b0489710180E4) that swapped with no name ([0x5a7e4bfd…](https://sepolia.etherscan.io/tx/0x5a7e4bfd2fb1f8ba890c678550a9d53ac0ab4c0088dde8d176b2f8f2728edd50)), then claimed `e2e-d2605597.nametag.eth` and swapped under it at PROBATION ([0xb26cc92f…](https://sepolia.etherscan.io/tx/0xb26cc92fafc9b153fe0721b3c3a28d1e0912bfd7fc2cde6e2c3a88fb76751e8f)). The records the page seeded read back through the Universal Resolver: `agent-context` with role "visitor", the pool and the hook; `agent-endpoint[mcp]`; `payment-preference` as ERC-7930 ntUSD on Sepolia.

The fleet regrew. Once `sniper` was blocked, the server's agent runner enrolled the clone `steady-2.nametag.eth` (ERC-8004 agent 11557) from the clone's own account: [0x7c09cb71…](https://sepolia.etherscan.io/tx/0x7c09cb7152b420c2640313676402eacb7f87b6f07308dc184d2e1d71c4902770) (block 12265445, sent by [0xd965…Eb0c](https://sepolia.etherscan.io/address/0xd965344bAAD7ABFd607629C7D380aD3de38CEb0c)). It inherits no score: it started at PROBATION and trades 50 ntUSD every 30 minutes. The keeper mirrors each grade into its ENS record, which read `4/4` after its first four trades graded benign ([0x7f3d0d7a…](https://sepolia.etherscan.io/tx/0x7f3d0d7ae72c5a57af79069e62185a8ce0eef76bba15dce2bc322251bf04735b)).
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

The subname itself stays: `sniper.nametag.eth` still resolves its `addr` and `agent-endpoint[mcp]`, because the keeper's roles cover only the score, `agent-context` and the link (Honest limits). What makes it pruned is that nothing links it to an agent any more, and the hook no longer enrolls it.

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
- **The page's server holds hot keys.** The demo swaps, the faucet and the clone's trades are signed by the page's server with the keys of `steady`, `anon`, `steady-2` and the faucet wallet, never the deployer's. Each has hard caps in code (README, Limits) and stops below a gas floor. A visitor's own-wallet swap is signed only in their wallet.
- **Anyone can lower `steady`'s score on Sepolia.** Pressing "Swap as steady.nametag.eth" and then pushing the price the same way, with free test tokens, makes that trade grade toxic. That can cost `steady` its TRUSTED tier. The server stops trading `steady` (and the clone `steady-2`) while one more trade could take it to the block floor, so the button cannot get it blocked for good (`server/src/swaps.ts` `couldReachFloor`).
- **The only LP is ours.** The pool's liquidity is the seeded full-range position (PositionManager token 42900), owned by the deployer. Visitors pay the fees, but every fee goes to that one position; letting visitors add liquidity is not built.
- **A pruned name still resolves.** Pruning clears a fleet agent's ENSIP-25 link and `agent-context` and unenrolls it; the subname, its `addr` and its `agent-endpoint[mcp]` stay.
- **A visitor's ENS score is self-attested.** A visitor's name lives on a resolver the visitor holds every role on but upgrade, so the visitor can write any `nametag.score` there. The keeper mirrors the real one; the hook's `agentOf` is the truth, and the page and `/mcp` read the hook. The fleet's names live on our resolver, where only the keeper writes the score.
- **Visitor names can be squatted, within the caps.** A claim needs the address's own signature, so nobody can claim for someone else's address, but a throwaway key can claim a free label: at most 2 per IP and 30 in all per day. A leaked page key could register unused labels under `nametag.eth`; it cannot change an existing name or anyone's records (`test/fork/VisitorClaimFork.t.sol`).
- **One server.** The page, its API and `/mcp` run as one process, with the keeper beside it. If it is down, the page says so. The contracts, the records and every link here stay on Sepolia.
- **The scripted flow.** `mover` is a labelled stand-in for an informed price move, and `sniper` knows its schedule. The demo shows the mechanism catching flow that trades ahead of moves, not a live arbitrageur.
