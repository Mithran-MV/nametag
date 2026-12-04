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
- A visitor's own wallet, a fresh account the test created ([0xDc4B…f7d4](https://sepolia.etherscan.io/address/0xDc4B147edB9001bDd7a7df39314D5EfC7Ee2f7d4)). The page's faucet minted it 1,000 ntUSD ([0x56cbe58b…](https://sepolia.etherscan.io/tx/0x56cbe58bf5fd405da8e95dbfb27cf47655bbf19d48176ad30acc5b3797e21734)) and 1 ntETH ([0x0acf6fe7…](https://sepolia.etherscan.io/tx/0x0acf6fe7982d54324a40b5dbd23d8fbaec4722cfb08a089757964d10d00781b8)), and sent it 0.003 Sepolia ETH for gas ([0xff652ebd…](https://sepolia.etherscan.io/tx/0xff652ebde1bb59d36aa464390431c9820d25d228525d975998463a341ad10ffe)). The visitor then swapped 100 ntUSD from its own account with no name: [0xd220780f…](https://sepolia.etherscan.io/tx/0xd220780faa4247994fadc879b7a6db851d0dd1f93a299ca0228ee2af4b886b85) (block 12265572). ANON, 1.00%, so 1 ntUSD to the LPs, paid from the test's fresh account rather than one of the page's demo wallets.
- MCP: `quote_fee` for `steady-2.nametag.eth` and 100 ntUSD answers `PROBATION`, 3,000 (0.30%), the same as the hook's `quote()`. `get_agent` returns the ENS records next to the hook's record, so `nametag.score` can be checked against the hook's `score/graded`.

A visitor's own name, from the second live run of the browser test (at c5adedd, 2 passed in 3.4 minutes). The test's fresh account [0xaEB1…A2e2](https://sepolia.etherscan.io/address/0xaEB15B35E9725D57f9E6826C412e7888863FA2e2) took test tokens and swapped with no name ([0x9b7cacbc…](https://sepolia.etherscan.io/tx/0x9b7cacbc9ee2ac15193fe0036a52aa63a5dfb1c142cd70e0b1230d589dc77e5e), ANON 1.00%). Then it claimed `e2e-aeb15b35.nametag.eth`, signing the claim in its wallet:
1. The page's wallet created the visitor's resolver, [0xF267…4cac](https://sepolia.etherscan.io/address/0xF2679ED88D47323c45aE8d1D24EB940987fe4cac), with its first records seeded: [0x812d78d4…](https://sepolia.etherscan.io/tx/0x812d78d4e306a909e468052cb4d1b709727758195040f6582f8a841631d2030a) (2,502,019 gas).
2. The page's wallet registered the label to the visitor on that resolver: [0xf1197500…](https://sepolia.etherscan.io/tx/0xf11975001d8f207253b39ac567384665092f8ad08f82f1bb16752e42c6994fe0) (608,791 gas).
3. The visitor's wallet registered ERC-8004 agent 11559 with `ens` metadata: [0xd5604ea5…](https://sepolia.etherscan.io/tx/0xd5604ea53b9156e84d519f7e67220d16a9159520c9117c9edd7c06b51dbc660f).
4. The visitor's wallet wrote the ENSIP-25 link on its own resolver: [0x7c65c38d…](https://sepolia.etherscan.io/tx/0x7c65c38d177bda1d2c528fc13e7dd79594eca31be1f78b28659399131f0d64ee).
5. The visitor's wallet enrolled: [0x212394f0…](https://sepolia.etherscan.io/tx/0x212394f085a86d6067b194f649c9e84d85e1d1a074bf81fb15081112f0de4d08) (1,127,790 gas).
6. It swapped 100 ntUSD under its name: [0xcc90f56e…](https://sepolia.etherscan.io/tx/0xcc90f56edae34473382549e2fb5337a84d46fb538d7311d06524875c6157fb12) (block 12265726). The hook priced it PROBATION, fee 3,000 (0.30%), for the visitor's name node, so 0.30 ntUSD went to the LPs, paid by the test's fresh account under the name it holds on its own resolver. The test is ours, so this shows the path works, not an outside visitor.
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
The keeper signs with its own key, never the deployer's. On our resolver it holds the `setText` role for six keys and nothing else: `nametag.score`, `agent-context`, `agent-endpoint[mcp]` and the ENSIP-25 key of each of the three fleet agents. The first four grants were in blocks 12265097 to 12265100; the first is [0xeb4263d5…](https://sepolia.etherscan.io/tx/0xeb4263d53db2cfca4575a0eb8fe3f6fc94d021f92b3de7175977dae8b204afbb). The grant for `agent-endpoint[mcp]` came in module 5, from `npm run ens:setup -- --keeper`: [0x61b85e44…](https://sepolia.etherscan.io/tx/0x61b85e449f5241d3229167fc067a0a6177ab80b02707a55342c56f671571a927) (block 12265915). That command then read all six back with `hasRoles`. On each `Graded` event it writes `nametag.score = "<score>/<graded>"`:
- `steady.nametag.eth` → `7/7`: [0xaf45514e…](https://sepolia.etherscan.io/tx/0xaf45514ef4ea0ade9ee0ba904a685783f36c115543a3c501e55556d798503d95) (block 12265182)
- `sniper.nametag.eth` → `-3/1`: [0xb456aee1…](https://sepolia.etherscan.io/tx/0xb456aee1de1dd2f45678947f54bf9015888c32bb90e0dbba8222183ce70f8e99), then `-6/2`: [0x38deb10d…](https://sepolia.etherscan.io/tx/0x38deb10d6fb1b929015170ba8b356f0eb9059e35dff6c9d7b57be96288f8e453) (block 12265195)

On `AgentBlocked` it pruned `sniper.nametag.eth`:
- it cleared the ENSIP-25 link: [0xdffe311b…](https://sepolia.etherscan.io/tx/0xdffe311b8ce1d416a3456026a2f097e3c99cf0878491a1307767611b7c43924c)
- it cleared `agent-context`: [0x4a889314…](https://sepolia.etherscan.io/tx/0x4a8893142719d0f0b202d7866a295fe07edfa990349ddc8bb5d8be23c4ee7975)
- it called `refresh`, which unenrolled the name: [0x1396772f…](https://sepolia.etherscan.io/tx/0x1396772f7f33c5be99fb32d2093af79de3f897754cd5fe4b1fd2ee180e3920ae)
- in module 5, once it held the role for that key, its start-up check of every blocked fleet name finished the prune by clearing `agent-endpoint[mcp]`: [0x9c8b92d1…](https://sepolia.etherscan.io/tx/0x9c8b92d12c6146543019d0954bec15662ef66fd05602edd939cb145755077440) (block 12265920)

Read back through the Universal Resolver after block 12265920: `sniper.nametag.eth`'s ENSIP-25 link, `agent-context` and `agent-endpoint[mcp]` are empty. The subname itself stays, with its `addr` and its last `nametag.score` (`-6/2`): the keeper has no role to remove a name or its address (Honest limits). What makes it pruned is that nothing links it to an agent or points to an endpoint any more, and the hook no longer enrolls it.

Read back through the Universal Resolver after the run: `steady` `nametag.score` = `7/7`, with `agent-context` naming the pool and the hook, and `payment-preference` = ntUSD's ERC-7930 address. `sniper` reads `-6/2` with `agent-context` empty.
## Numbers
### The LP simulation
The same order flow runs through a static 0.30% pool, the Nametag pool and a flat 1.00% pool, and the LP's result is measured in each. It runs locally in Foundry, against the hook's own code with the live parameters (the only change is a test-only `enroll` that skips the ENS and ERC-8004 lookups). To reproduce it, with no keys and no network:

```bash
npm run sim                          # forge script script/Simulate.s.sol, then scripts/sim-report.mjs
node scripts/check-proof.mjs --rerun # re-runs it and compares the output byte for byte
```

How it works ([ADR-0007](decisions/ADR-0007-lp-simulation.md), `test/sim/SimEngine.sol`):
- **Four pools, one flow.** Each has the live pool's tokens, start price and liquidity. `nametag` is the hook as deployed: a blocked agent keeps trading with no name, at 1.00%. `nametag-rotate` is the same hook, but a blocked agent comes back as a brand-new name, account and agentId, which starts at PROBATION (0.30%): the Sybil case. `flat-1pct` is a plain v4 pool with a fixed 1.00% fee and no hook, which answers "why not charge everyone 1.00%?". It was added after the first results, by an [ADR-0007 addendum](decisions/ADR-0007-lp-simulation.md) that fixed its rules before its first run, and the three other pools' numbers did not change.
- **A fair price outside the pool**, a random walk plus news jumps, fixed in advance by the seed. An anonymous arbitrageur trades each pool's price to the edge of its no-profit band, the fair price ± its own fee, whenever the price is outside it. It pays 1.00% in the Nametag pools, so their prices lag the fair price more. Three honest agents and one anonymous trader trade at random. One informed agent trades one block before each piece of news, in its direction.
- **The LP's result for each swap** is what the pool received minus what it paid out, fees included, valued at the fair price a few blocks later. Fees come from the pool's own fee growth. `test/sim/Simulation.t.sol` checks the books: summed over every swap, they equal the LP position's change, to within v4's rounding. That test does not check which flow each swap is booked to.

What it does not show:
- **Flow is held fixed.** Every pool gets the same trades, except that the informed agent skips news no bigger than a 1.00% fee wherever it pays one: once blocked in `nametag`, and always in `flat-1pct`. Anonymous traders keep paying 1.00% in the Nametag pool, and honest agents do not trade more when their fee falls. A real market would move flow in both directions; the simulation measures neither. Fixed flow favours the flat pool most, since every named trade keeps paying it 1.00%.
- **The news is frequent and large**, so that a 10-hour run has enough informed trades to grade. Both settings are stress cases, not a forecast of an LP's return.
- **A flat 1.00% pool earns the LP more than the Nametag pool**, in every run of both settings, with flow held fixed (below). Almost all of the difference is the 1.00% fee the honest agents pay there. Whether named, benign flow would move to the cheaper fee, which is Nametag's case against a flat 1.00% pool, is not simulated.
- **Grading reads only this pool's prices.** The Nametag pool's price lags the fair price by up to the arbitrageur's 1.00% fee. So an informed trade can make the LP lose against the fair price yet close inside the grading threshold. This is the likely reason only part of the informed agent's trades grade toxic, and fewer with smaller news (reasoning from the mechanism; the simulation does not record why each trade graded as it did).

The numbers below are written by `scripts/sim-report.mjs` from `sim/results.jsonl`, never by hand; `node scripts/check-proof.mjs` fails if they differ.

<!-- sim:start: written by scripts/sim-report.mjs from sim/results.jsonl; do not edit by hand -->

Settings, from [ADR-0007](decisions/ADR-0007-lp-simulation.md), which says they were fixed before the first full run. That is our own account: git first shows them in the same commits as the results. They are: 3,000 blocks a run, then 7 with only the arbitrageur and the keeper; markout 10 blocks after each swap; fair-price steps uniform within ±0.07% a block; news in 1% of blocks; 3 honest agents and one anonymous trader, each trading in 5% of blocks, 100 to 1,000 ntUSD; the informed agent trades 1,000 ntUSD one block before each piece of news.

Hook parameters, the live hook's (`node scripts/check-proof.mjs` compares them): fees 10000 / 3000 / 500, W 5, θ 30 bps, K 3, M 5, GOOD 5, FLOOR -6, REWARD 1, PENALTY 3, scoreMax 7, C 10, R 64, minAmount0 1 ntUSD. Pools start at the live pool's price and liquidity (44721359549995793).

**±2% news.** Over 20 runs of 3,000 blocks each, the LP's net result was a mean of −3,203 ntUSD a run in the static 0.30% pool, −1,084 in the Nametag pool and 1,147 in the flat 1.00% pool (runs ranged from −5,445 to −1,806, from −2,794 to 238, and from −690 to 2,539). The Nametag pool's LP did better than the static pool's by 2,119 ntUSD a run on average, and better in 20 of 20 runs. It did worse than the flat pool's by 2,232 ntUSD a run on average, and worse in 20 of 20 runs.
- Of the difference from the static pool, 1,813 ntUSD (85.5%) is the arbitrageur's row, 565 (26.7%) the anonymous trader's and −258 (−12.2%) the named flow's. The first two pay the anonymous 1.00% instead of 0.30%, and the arbitrageur trades less often. The anonymous trader's part holds only if that flow stays at 1.00% (SPEC section 5). So this gain comes from charging unnamed flow 1.00%, not from grading.
- Against the flat 1.00% pool, the honest agents' row is 2,203 ntUSD lower in the Nametag pool: 98.7% of the difference between the two. The honest agents pay 1.00% in the flat pool, and in the Nametag pool 0.30% as enrolled agents or 0.05% inside an allowance they earned: they paid 2,501 ntUSD in fees a run in the flat pool and 298 in the Nametag pool, 88.1% less. The arbitrageur's row was −1,996 in the Nametag pool and −1,997 in the flat pool, and the anonymous trader's 829 and 829: both pay 1.00% in both pools. The informed agent's row was −303 and −273. So, with the flow held fixed, a flat 1.00% pool earns the LP more than the Nametag pool, and the difference is mostly the lower fees Nametag charges enrolled agents. Nametag's case against a flat 1.00% pool is that named, benign flow would choose the cheaper fee, or avoid a pool that charges it 1.00%. The simulation holds flow fixed, so it does not test that.
- Before fees, the LP lost 6,076 ntUSD to price moves (its markout loss) in the static pool, 6,047 in the Nametag pool and 6,048 in the flat pool, within 0.5% of each other. So the differences between the pools are fee income, not smaller losses. With the flow held fixed, the informed agent's trades still happen in every pool.
- On the named flow alone (honest agents and the informed agent), the LP's net was 341 ntUSD in the static pool and 83 in the Nametag pool, lower by 258. The honest agents paid 450 ntUSD less in fees (60.2% of what they paid in the static pool), and with the same flow that discount comes out of the LP's income. The informed agent's row moved from −479 to −303 ntUSD when, once blocked, it traded with no name at 1.00%, and to −478 when it came back under new identities instead.
- When the informed agent came back under a new identity each time it was blocked, the LP lost to it about what it loses in the static pool: −478 ntUSD a run in `nametag-rotate`, against −479. Identity rotation, which costs nothing on Sepolia, cancels the hook's protection from informed flow (SPEC section 5).
- At the honest agents' measured LP net per ntUSD traded in the Nametag pool, their volume there would have to be 67.0% higher for the named flow to earn the LP what it earns in the static pool, and 578.7% higher for the Nametag pool's LP to earn what the flat pool's LP earns if the flat pool keeps its flow. The simulation keeps volume fixed (SPEC section 5), so it does not show whether a lower fee brings that volume, or whether a 1.00% fee drives it away.
- Grading in the Nametag pool: 142 of 9,017 honest trades graded toxic (a false-toxic rate of 1.6%), and 0 of 60 honest agents were blocked. 54 of 83 of the informed agent's named trades graded toxic (65.1%); it was blocked in 20 of 20 runs. 75.7% of the honest agents' named trades were priced TRUSTED (0.05%).

| ±2% news, mean of 20 runs, ntUSD | static 0.30% | Nametag | Nametag, blocked agents rotate | flat 1.00% |
|---|---:|---:|---:|---:|
| LP net from the honest agents | 820 | 386 | 386 | 2,589 |
| LP net from the informed agent | −479 | −303 | −478 | −273 |
| LP net from the anonymous traders | 264 | 829 | 829 | 829 |
| LP net from the arbitrageur | −3,808 | −1,996 | −1,995 | −1,997 |
| **LP net, all flow** | **−3,203** | **−1,084** | **−1,258** | **1,147** |
| lowest and highest run | −5,445 to −1,806 | −2,794 to 238 | −3,054 to 138 | −690 to 2,539 |
| trades a run: honest agents / informed agent / anonymous traders / arbitrageur | 451 / 29 / 145 / 406 | 451 / 29 / 145 / 293 | 451 / 29 / 145 / 293 | 451 / 29 / 145 / 293 |
| LP fees, all flow | 2,873 | 4,962 | 4,788 | 7,196 |
| LP markout loss, all flow (fees minus net) | 6,076 | 6,047 | 6,047 | 6,048 |
| fees the honest agents paid | 748 | 298 | 298 | 2,501 |
| fees the informed agent paid | 86 | 260 | 86 | 289 |
| honest trades graded toxic (false-toxic rate) | n/a | 142 of 9,017 (1.6%) | 142 of 9,017 (1.6%) | n/a |
| honest agents blocked | n/a | 0 | 0 | n/a |
| informed named trades graded toxic | n/a | 54 of 83 (65.1%) | 339 of 570 (59.5%) | n/a |
| times the informed agent was blocked | n/a | 20 | 112 | n/a |
| informed trades skipped (news not above the 1.00% fee it faces) | 0 | 0 | 0 | 0 |
| honest named trades priced TRUSTED | n/a | 75.7% | 75.7% | n/a |
| entries expired ungraded | n/a | 0 | 0 | n/a |

**±1% news.** Over 20 runs of 3,000 blocks each, the LP's net result was a mean of 292 ntUSD a run in the static 0.30% pool, 803 in the Nametag pool and 3,108 in the flat 1.00% pool (runs ranged from −185 to 684, from 329 to 1,196, and from 2,679 to 3,470). The Nametag pool's LP did better than the static pool's by 510 ntUSD a run on average, and better in 19 of 20 runs. It did worse than the flat pool's by 2,305 ntUSD a run on average, and worse in 20 of 20 runs.
- Of the difference from the static pool, 327 ntUSD (64.1%) is the arbitrageur's row, 565 (110.8%) the anonymous trader's and −382 (−74.9%) the named flow's. The first two pay the anonymous 1.00% instead of 0.30%, and the arbitrageur trades less often. The anonymous trader's part holds only if that flow stays at 1.00% (SPEC section 5). So this gain comes from charging unnamed flow 1.00%, not from grading.
- Against the flat 1.00% pool, the honest agents' row is 2,252 ntUSD lower in the Nametag pool: 97.7% of the difference between the two. The honest agents pay 1.00% in the flat pool, and in the Nametag pool 0.30% as enrolled agents or 0.05% inside an allowance they earned: they paid 2,501 ntUSD in fees a run in the flat pool and 248 in the Nametag pool, 90.1% less. The arbitrageur's row was −284 in the Nametag pool and −329 in the flat pool, and the anonymous trader's 830 and 829: both pay 1.00% in both pools. The informed agent's row was −99 and 0. So, with the flow held fixed, a flat 1.00% pool earns the LP more than the Nametag pool, and the difference is mostly the lower fees Nametag charges enrolled agents. Nametag's case against a flat 1.00% pool is that named, benign flow would choose the cheaper fee, or avoid a pool that charges it 1.00%. The simulation holds flow fixed, so it does not test that.
- Before fees, the LP lost 1,703 ntUSD to price moves (its markout loss) in the static pool, 1,696 in the Nametag pool and 1,696 in the flat pool, within 0.4% of each other. So the differences between the pools are fee income, not smaller losses. Once blocked, the informed agent skipped 278 trades in the Nametag pool, and the LP's markout loss to it fell from 275 to 142 ntUSD a run; its markout loss to the arbitrageur went from 1,533 to 1,692. In the flat 1.00% pool the news was never bigger than the 1.00% fee, so the informed agent skipped all 581 of its trades.
- On the named flow alone (honest agents and the informed agent), the LP's net was 639 ntUSD in the static pool and 257 in the Nametag pool, lower by 382. The honest agents paid 499 ntUSD less in fees (66.8% of what they paid in the static pool), and with the same flow that discount comes out of the LP's income. The informed agent's row moved from −188 to −99 ntUSD when, once blocked, it traded with no name at 1.00%, and to −189 when it came back under new identities instead.
- When the informed agent came back under a new identity each time it was blocked, the LP lost to it about what it loses in the static pool: −189 ntUSD a run in `nametag-rotate`, against −188. Identity rotation, which costs nothing on Sepolia, cancels the hook's protection from informed flow (SPEC section 5).
- At the honest agents' measured LP net per ntUSD traded in the Nametag pool, their volume there would have to be 107.3% higher for the named flow to earn the LP what it earns in the static pool, and 647.4% higher for the Nametag pool's LP to earn what the flat pool's LP earns if the flat pool keeps its flow. The simulation keeps volume fixed (SPEC section 5), so it does not show whether a lower fee brings that volume, or whether a 1.00% fee drives it away.
- Grading in the Nametag pool: 79 of 9,017 honest trades graded toxic (a false-toxic rate of 0.9%), and 0 of 60 honest agents were blocked. 79 of 303 of the informed agent's named trades graded toxic (26.1%); it was blocked in 12 of 20 runs. 82.6% of the honest agents' named trades were priced TRUSTED (0.05%).

| ±1% news, mean of 20 runs, ntUSD | static 0.30% | Nametag | Nametag, blocked agents rotate | flat 1.00% |
|---|---:|---:|---:|---:|
| LP net from the honest agents | 827 | 356 | 358 | 2,608 |
| LP net from the informed agent | −188 | −99 | −189 | 0 |
| LP net from the anonymous traders | 264 | 830 | 829 | 829 |
| LP net from the arbitrageur | −611 | −284 | −244 | −329 |
| **LP net, all flow** | **292** | **803** | **754** | **3,108** |
| lowest and highest run | −185 to 684 | 329 to 1,196 | 329 to 1,071 | 2,679 to 3,470 |
| trades a run: honest agents / informed agent / anonymous traders / arbitrageur | 451 / 29 / 145 / 406 | 451 / 15 / 145 / 199 | 451 / 29 / 145 / 194 | 451 / 0 / 145 / 201 |
| LP fees, all flow | 1,995 | 2,498 | 2,445 | 4,804 |
| LP markout loss, all flow (fees minus net) | 1,703 | 1,696 | 1,692 | 1,696 |
| fees the honest agents paid | 748 | 248 | 248 | 2,501 |
| fees the informed agent paid | 87 | 43 | 82 | 0 |
| honest trades graded toxic (false-toxic rate) | n/a | 79 of 9,017 (0.9%) | 79 of 9,017 (0.9%) | n/a |
| honest agents blocked | n/a | 0 | 0 | n/a |
| informed named trades graded toxic | n/a | 79 of 303 (26.1%) | 150 of 581 (25.8%) | n/a |
| times the informed agent was blocked | n/a | 12 | 22 | n/a |
| informed trades skipped (news not above the 1.00% fee it faces) | 0 | 278 | 0 | 581 |
| honest named trades priced TRUSTED | n/a | 82.6% | 82.6% | n/a |
| entries expired ungraded | n/a | 0 | 0 | n/a |

![LP net by flow, ±2% news](../sim/lp-net.svg)

<!-- sim:end -->

### Gas per swap
`npm run gas` measures it with no keys, in about four minutes. It forks Sepolia with anvil 1.9.0 and sends each case below as its own transaction. On the checks in docs/FACTS.md, anvil's default hardfork matched Sepolia's gas (an `approve`: 128k on the fork, 129k on Sepolia).
- **The swaps:** ntUSD sold through the live Nametag pool from each agent's own account, and the same sell through a plain 0.30% v4 pool with no hook. The script creates the plain pool on the fork with the same tokens, price and liquidity.
- **Each number:** the receipt's `gasUsed` for the whole transaction (the 21k base, calldata, `PoolSwapTest`, `PoolManager`, the hook and both tokens). Storage writes are counted from the fork's opcode trace.
- **Which swaps open a block:** every case except the second row is the first swap in its block.
- **Two records are set on the fork,** to exactly what the hook itself leaves, and read back through `agentOf`, because no live name is in that state today:
  - the new name's record, with no allowance and nothing pending, as `enroll` leaves it;
  - for the blocking grade, a score one toxic grade above the floor.

Fork of block 12268071, 2026-12-04.

| Swap | Tier · fee | Gas | The hook adds | Storage writes |
|---|---|---|---|---|
| Plain 0.30% pool, no hook | n/a | 157,393 | n/a | 6 |
| No name, a later swap in the same block | ANON · 1.00% | 177,739 | +20,346 (+13%) | 7 |
| No name, the block's first swap (records its open price) | ANON · 1.00% | 202,528 | +45,135 (+29%) | 9 |
| Name tag `e2e-d2605597`, queued for grading | PROBATION · 0.30% | 470,443 | +313,050 (+199%) | 13, 2 of them to empty slots |
| Name tag `steady-2`, inside its allowance, queued | TRUSTED · 0.05% | 490,506 | +333,113 (+212%) | 13, 2 to empty slots |
| Name tag `steady`, 300 ntUSD, queued | VERIFIED · 0.30% | 492,159 | +334,730 (+213%; the plain pool's 300 ntUSD sell used 157,429) | 13, 2 to empty slots |
| A new name's first trade (`e2e-aeb15b35`, its record as `enroll` leaves it) | PROBATION · 0.30% | 593,220 | +435,827 (+277%) | 13, 3 to empty slots |
| No name, grading three trades in a busy pool (each over 6 block prices) | ANON · 1.00% | 365,499 | +208,106 (+132%) | 24 |
| No name, grading one trade that blocks its agent | ANON · 1.00% | 575,091 | +417,698 (+265%) | 17, 3 to empty slots |
| Blocked name `sniper`: reverts `AgentBlocked` | n/a | 101,181 | n/a | 2 |

- **No name:** 13% to 29% more than a plain swap. The block's first swap records the block's open price; later ones only read it.
- **A name tag costs about three times a plain swap.**
  - 216,040 gas of the extra is two writes to empty storage slots, 108,020 each on Sepolia's schedule.
  - The trade is queued for grading, and the queue never reuses a slot: `tail` only grows, and grading deletes the entry.
- **A name's first trades cost one more empty slot,** 593,220 in all. The record's allowance and pending amount share a slot, which `enroll` leaves empty. It fills once a good grade gives the name an allowance, and empties again if toxic grades take the allowance back to zero.
- **Grading costs about 54k gas a trade in a busy pool:** (365,499 − 202,528) / 3 = 54,324. Whoever touches the pool after a trade's window closes pays it: a later swapper, or the keeper's `checkpoint`.
- **A grade that blocks its agent costs about 373k:** 575,091 − 202,528 = 372,563. The block writes three empty slots (the name, the account and the agentId), so the agent can never come back under any of them.
  - The worst swap would grade K = 3 such trades at once: about 1.3M gas by the same arithmetic, not measured. It needs three agents whose blocking trades close in the same block.
- **When the discount pays for its gas.** Arithmetic on the table, not a measurement:
  - A name-tag swap at PROBATION uses 267,915 more gas than a no-name swap that opens its block (470,443 − 202,528) and saves 0.70% of the trade.
  - A TRUSTED swap uses 287,978 more (490,506 − 202,528) and saves 0.95%.
  - The discount covers the extra gas once the trade is worth more than extra gas × gas price ÷ the saving. At an assumed 1 gwei and an assumed ETH price of $3,000, that is about $115 at PROBATION and $91 at TRUSTED; at 0.01 gwei, about $1.15 and $0.91.
  - Not counted: about 54k gas to grade the trade later, paid by whoever swaps then.
- **The cost does not grow with use.** A swap reads one agent record and grades at most K = 3 trades, each over at most W + 1 block prices, however many agents or queued trades there are.
- **A pool's first 64 blocks cost one more empty slot.** Read from source: until the hook has R = 64 price snapshots, each block's first swap writes its snapshot to an empty slot. The live pool is past that: `snapCount()` read 175 at block 12268090.
- **A blocked name stops early:** its revert uses 101,181 gas and moves nothing.
- **On Foundry's `cancun` EVM schedule** (`forge test --match-contract GasTest -vv`), the hook adds:
  - +16k to +43k with no name;
  - +128k with a name tag;
  - +140k for a swap that grades three trades.

  That test measures every swap inside one test transaction, so it leaves out the 21k base and later swaps find some storage warm. Its plain swap uses 126,958.
- **A queue that reuses its slots would remove most of the name-tag cost.** The two empty-slot writes would become ordinary writes, about 10,100 each in this trace. Not built or measured, and not free:
  - grading would lose the refunds it now gets for deleting entries;
  - a full ring must refuse or wait, never overwrite a trade that is not graded yet, or a trader could push its trade out before it is graded.

  The deployed, verified hook stays as it is.
- **The fork's swappers approve the router without limit,** so the token transfer writes no allowance, the same in both pools. The agents' bounded approvals add one ordinary write to every swap, with or without the hook.
- **The receipts recorded on Sepolia on the first day are higher.** Not traced: the public RPC serves no archive state.
  - The ANON and PROBATION receipts are 108,310 and 108,230 above the fork's, close to one empty-slot write (108,020). The two one-time cases above would explain that.
  - Quote the fork's table. `npm run gas` measures it again at the latest block. With an archive endpoint in `RPC_URL`, `npm run gas -- --block 12268071` replays this run.

  | Recorded swap | Gas |
  |---|---|
  | ANON: `anon` sells 150 ntUSD ([0xe866babd…](https://sepolia.etherscan.io/tx/0xe866babd9c785010d5b36fcfb61b89aa42df86f0af50ec5b762842ab101bdf0b)) | 310,838 |
  | PROBATION: `steady` sells 200 ([0xfeb46267…](https://sepolia.etherscan.io/tx/0xfeb4626799dd760ce8d224d55bf37d4930bcbbea5c9f9929a9766c456484bee4)) | 578,673 |
  | VERIFIED: `steady` sells 300 ([0x184b3fbc…](https://sepolia.etherscan.io/tx/0x184b3fbc729c0ce33458daabaaf347e17891648d4a568a5a17345536da48eef9)) | 466,812 |
  | TRUSTED: `steady` buys 50 ([0x57b675a2…](https://sepolia.etherscan.io/tx/0x57b675a253e09522aca0476543d7f5ab7dc1288fb8df3a7fb760f3c1540e8487)) | 579,207 |
  | ANON: a visitor's own wallet sells 100 ([0xd220780f…](https://sepolia.etherscan.io/tx/0xd220780faa4247994fadc879b7a6db851d0dd1f93a299ca0228ee2af4b886b85)) | 299,182 |

## Honest limits
These are the hook's known limits after the module 1 review. SPEC.md section 5 has the details; docs/decisions/ADR-0002 has the reasons.
- **Testnet economics.** On Sepolia, holding the pool price away from fair value to make an honest agent look toxic is cheap. The demo shows the mechanism, not its economic security.
- **The score counts trades.** An agent can reach the good-score threshold with many minimum-size benign trades. The TRUSTED allowance grows with benign volume, so that buys only a small cheap-fee allowance.
- **Identity rotation.** A brand-new identity (new name, account and agentId) starts at PROBATION (0.30%), not 0.05%. Changing only one or two parts keeps a negative score.
- **The amount0 estimate.** For swaps that name a token1 amount, the tier check uses an estimate at the block-open price, so one trade can overshoot the remaining allowance. Trades below the grading minimum pay the anonymous fee.
- **Expiry.** An entry left ungraded for more than `R` touched blocks expires. It loses the agent its allowance but does not move its score.
- **Strict grading.** Any price in the window beyond the threshold marks a trade toxic, so noise can mark an honest trade toxic. The simulation measures how often (Numbers: the false-toxic rate).
- **The simulation's LP gain is fee income from anonymous flow.** In the simulation, the Nametag pool's advantage over the static pool comes from the arbitrageur and the anonymous trader paying 1.00%, not from smaller losses to price moves. On the named flow alone the LP earns less, because honest agents pay less with the same volume. With flow held fixed, a flat 1.00% pool earns the LP more than the Nametag pool in every run, because the honest agents pay it 1.00%; whether they would move to Nametag's lower fee is not simulated. An informed agent that comes back under a new identity each time it is blocked costs the LP about what it costs in the static pool (Numbers).
- **Gas.** On Sepolia's gas schedule, a swap with a name tag costs about three times a plain v4 swap (470k to 492k gas against 157k), and a name's first trades about 3.8 times (593k). Most of the extra is writes to empty storage slots that queue the trade for grading. A swap with no name costs 13% to 29% more. Grading costs about 54k gas a trade, and a grade that blocks its agent about 373k; one swap grades at most three (Numbers, "Gas per swap"). `enroll` costs 1.1M to 1.2M, and a `checkpoint` that records a price about 176k (ADR-0004).
- **The keeper's roles cover every name under `nametag.eth`.** ENSv2 grants a record setter per key, across all names on a resolver, not per name. The keeper key can write `nametag.score`, `agent-context`, `agent-endpoint[mcp]` and the fleet's ENSIP-25 keys on any name on our resolver, `nametag.eth` itself included. So a leaked keeper key could point a fleet agent's `agent-endpoint[mcp]` at a hostile MCP server that reports false tiers. It could write a false `nametag.score` on a fleet name, or put the ENSIP-25 link back on the pruned `sniper` so that it looks linked again; `enroll` would still refuse it (`PreviouslyBlocked`). The key also holds root `setText` on each visitor's resolver, which covers every text key of that name (SPEC section 5). The fee a swap pays and the real score come only from the hook, so an agent should check that endpoint against the page's address in the README, or read `agentOf` and `quote` from the hook directly. The key cannot change a score or lift a block in the hook (SPEC section 5). By clearing a fleet agent's ENSIP-25 link it could get that agent unenrolled by anyone's `refresh`, until the deployer sets the link again and the agent re-enrolls. The deployer can take a grant back with `revokeRoles` (read from the ENS docs, not tried here).
- **The deploy approvals stay open.** `script/Deploy.s.sol` approved Permit2 and the PositionManager without limit, for the deployer's own test tokens, and that approval remains. The script ran once and refuses to run again, so it stays as it ran.
- **A blocked agent can still trade anonymously.** The block refuses swaps that name the blocked agent. Its account can still send a swap with empty `hookData`, which the hook prices like any stranger's: ANON, 1.00%, with no record kept (SPEC section 4: no name means anonymous). The block takes away the identity's cheaper fees and its standing, not access to a permissionless pool.
- **The page's server holds hot keys.** The demo swaps, the faucet and the clone's trades are signed by the page's server with the keys of `steady`, `anon`, `steady-2` and the faucet wallet, never the deployer's. Each has hard caps in code (README, Limits) and stops below a gas floor. A visitor's own-wallet swap is signed only in their wallet.
- **Anyone can lower `steady`'s score on Sepolia.** Pressing "Swap as steady.nametag.eth" and then pushing the price the same way, with free test tokens, makes that trade grade toxic. That can cost `steady` its TRUSTED tier. The server stops trading `steady` (and the clone `steady-2`) while one more trade could take it to the block floor, so the button cannot get it blocked for good (`server/src/swaps.ts` `couldReachFloor`).
- **The only LP is ours.** The pool's liquidity is the seeded full-range position (PositionManager token 42900), owned by the deployer. Visitors pay the fees, but every fee goes to that one position; letting visitors add liquidity is not built.
- **A pruned name still resolves.** Pruning clears a fleet agent's ENSIP-25 link, `agent-context` and `agent-endpoint[mcp]` and unenrolls it; the subname, its `addr` and its last `nametag.score` stay.
- **One account per agent, with no signed-consent list.** Each agent's name records one account: its `addr`, which is also the account the hook enrolled and the only one whose swaps carry the name's tier. A record listing every account an agent operates, each with that account's signed consent, is not built.
- **A visitor's ENS score is self-attested.** A visitor's name lives on a resolver the visitor holds every role on but upgrade, so the visitor can write any `nametag.score` there. The keeper mirrors the real one; the hook's `agentOf` is the truth, and the page and `/mcp` read the hook. The fleet's names live on our resolver, where only the keeper writes the score.
- **Visitor names can be squatted, within the caps.** A claim needs the address's own signature, so nobody can claim for someone else's address, but a throwaway key can claim a free label: at most 2 per IP and 30 in all per day. A leaked page key could register unused labels under `nametag.eth`; it cannot change an existing name or anyone's records (`test/fork/VisitorClaimFork.t.sol`).
- **The town replays before it goes live.** When the town opens (at `/`, and `/play`), it replays the last four swaps in the feed, each with the grade that followed it. While they play, the town crier shows "Replay of earlier swaps", and each of its lines says "Replayed" with its age. After that it plays each row the feed adds while the page is open. A row can play late: the server may index it a poll late, a beat waits while a panel is open, and in a burst the oldest beats are skipped (they still reach the log). So the log gives each row's own block time, not "now". Within one transaction the swap plays before the grades and block the hook emitted ahead of it. Who plays whom is the page's choice: the fleet by label, anyone else by a hash of their address. The fees, tiers, LP amounts and transactions it shows come from the hook's events.
- **What finishes a quest.**
  - "Coins for the road": a balance above zero.
  - "Trade as a stranger", "Get a name tag" and "Trade with your name": a row in the hook's feed from the connected account (a `SwapPriced` with that sender, an `Enrolled` with that account), the oldest first.
  - "Watch the gate": the beat on the map of the demo swap this page sent.
  - "See a refusal": the lock-up's live dry run returning `AgentBlocked`.
  
  A finished quest is kept in the browser, so it stays done after its row leaves the feed. Clearing site data resets it, and nothing is lost on chain. The "saved" figure on the last quest is the swap's input times the difference between the stranger's fee and the fee it paid, computed on the page from the event.
- **Other visitors are not on chain.** The characters walking the town who are not agents are other people's browsers, relayed by the server at `/ws` with no names. Their positions and emotes prove nothing; every agent in town is a chain event.
- **One server.** The page, its API and `/mcp` run as one process, with the keeper beside it. If it is down, the page says so. The contracts, the records and every link here stay on Sepolia.
- **The scripted flow.** `mover` is a labelled stand-in for an informed price move, and `sniper` knows its schedule. The demo shows the mechanism catching flow that trades ahead of moves, not a live arbitrageur.
