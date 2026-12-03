# Nametag

A Uniswap v4 hook that prices every swap by who is swapping. Agents that trade under an ENS name, linked both ways to an ERC-8004 registry entry, pay less once the pool has graded their past trades as harmless to its liquidity providers. Unknown flow pays the most. Agents whose trades keep hurting LPs are refused on chain, and the fee difference goes to the LPs.

Built during ETHGlobal Agentic Markets (December 2026). Sepolia testnet only.

**Live: [nametag.hacklabs.in](https://nametag.hacklabs.in).** Open it with no wallet and make a demo agent swap on Sepolia, watch the hook price each swap in the live feed, check that a blocked agent's swap reverts, or look up any agent's record. With a browser wallet you can claim test tokens and swap yourself, then claim a name like `you.nametag.eth`, enroll it and swap under it. Agents can ask the same questions over MCP at `https://nametag.hacklabs.in/mcp`.

**Status: module 4 of 6.** The hook, its pool and two test tokens are deployed on Sepolia, with source verified on Etherscan and Sourcify. The demo fleet has traded through it: a swap at each fee tier, an agent blocked after two toxic trades and then refused on chain, and the keeper mirroring each score into the agent's ENS record. Since the block, a clone (`steady-2`) has enrolled from its own key and trades at the enrolled fee. Every transaction is linked in [docs/PROOF.md](docs/PROOF.md). Next comes the simulation (module 5); see docs/BUILD_PLAN.md.

## How it works

Every swap through the Nametag pool:

1. names an ENS node in `hookData`, or nothing (anonymous);
2. counts as that agent only if the account submitting the swap is the one the name was enrolled to;
3. reverts `AgentBlocked(node)` if that agent is blocked;
4. grades a few earlier agent trades whose window has closed, by comparing each trade's execution price with the pool's block-open prices over the following blocks;
5. pays a fee by tier: anonymous 1.00%, enrolled 0.30%, a good record 0.05% (within an allowance earned by benign volume);
6. sends that fee to the pool's LPs.

A keeper mirrors each agent's score into its ENS record and prunes a blocked fleet agent's name. Once a fleet agent is blocked, the server enrolls a clone, `steady-2`, from the clone's own key. The clone inherits no score and starts at the enrolled fee, like any new agent. A blocked agent can still swap without naming itself, at the anonymous 1.00% fee, like anyone else. A visitor's own wallet swaps without a name at first, so it pays the anonymous fee too. A visitor can then claim `<label>.nametag.eth`: the page creates the name on a resolver the visitor holds, and the visitor's wallet registers it with ERC-8004, links the two, enrolls and swaps at the enrolled fee.

Full protocol, data layouts and trust assumptions: [SPEC.md](SPEC.md). Verified addresses and versions: [docs/FACTS.md](docs/FACTS.md).

## Quickstart

Needs [Foundry](https://getfoundry.sh) (tested with forge 1.9.0, stable), Node 22.12 or later, and git.

```bash
git clone --recurse-submodules https://github.com/Mithran-MV/nametag.git
cd nametag
forge test --no-match-path 'test/fork/*'
```

These tests need no keys and no network. They run against a local v4 PoolManager deployed from its canonical bytecode. If you cloned without `--recurse-submodules`, run `git submodule update --init --recursive` first. Dependency pins (v4-core, v4-periphery, OpenZeppelin, forge-std, hookmate) are listed in [docs/FACTS.md](docs/FACTS.md).

The fork tests run `enroll` and `refresh` against the real Sepolia names, the ENS Universal Resolver and the ERC-8004 registry. They need network access and no keys. They use `RPC_URL` if it is set, else the public Sepolia RPC in `deployments/sepolia.json`. They fork the latest block, because free public endpoints serve only recent state. With an archive endpoint, set `FORK_BLOCK` to replay a fixed block.

```bash
forge test --match-path 'test/fork/*'
```

If a fork fails, Foundry's error can include the RPC URL, so use an endpoint without a key in its URL when you share output.

The TypeScript side (ENS setup, the agents, the keeper and the page's server) has its own tests:

```bash
npm ci
npm run test:ts
npm run typecheck
```

The live page and its server run locally without any key. Reads, the feed, name lookups and `/mcp` work. The demo-swap buttons and the faucet show as not set up, because only the hosted server holds those wallets.

```bash
npm run web:build
npm run server                    # http://127.0.0.1:3310 (PORT to change it)
```

The browser test walks the visitor path: a demo swap with no wallet, then an injected wallet that claims test tokens, swaps, claims an `e2e-…` name, registers, links and enrolls it, and swaps under it. It sends real Sepolia transactions, so by default it runs against the live page. It needs Chrome installed.

```bash
npm run test:e2e                  # NAMETAG_URL=http://127.0.0.1:3310 to point it at a local server
```

### Running it on Sepolia yourself

None of this is needed to check anything: [docs/PROOF.md](docs/PROOF.md) links every transaction. Each step writes to chain, so it needs a funded Sepolia key in `.env` (copy `.env.example`): `DEPLOYER_PRIVATE_KEY`, plus `RPC_URL` and `ETHERSCAN_API_KEY` for the deploy. Every step reads and writes addresses in `deployments/sepolia.json`, and each refuses to run while its account has a transaction pending.

```bash
forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --slow --verify   # tokens, mined hook, pool, seeded LP
npm run check:deployments         # every contract address has code and the pool is initialized (no key needed)
npm run ens:setup steady sniper   # parent name, agent subnames, ERC-8004 entries, records, keeper roles (idempotent)
npm run fleet:fund                # gas and test tokens for the fleet (idempotent)
npm run keeper                    # leave running: checkpoints, grades, score records, prunes
npm run agents:demo               # the scripted run: a swap at each tier, a block, a refused swap
```

Fleet and keeper keys are derived from the deployer key (`ens/src/keys.ts`), or read from `NAMETAG_KEY_<LABEL>` where the deployer key must not be present. The hosted server and keeper hold only those keys, never the deployer key, and the server refuses to start if it sees one. Each agent has a per-swap, daily-count and daily-notional cap in `agents/src/caps.ts`. To run the page's signing paths locally with keys derived from your own `.env`, use `NAMETAG_LOCAL=1 npm run server`. Run it only while no other machine is using those keys, since each key must have a single writer.

What the Solidity tests cover, by file: `PoolBinding` (one pool, `WrongPool`), `Snapshots` (block-open prices), `Pricing` and `Tiers` (who is swapping, fee tiers, LP fees), `Grading` (markouts, allowance), `Blocking` (`AgentBlocked`, `PreviouslyBlocked`, `NotTheAccount`, the swap that blocks its own agent), `Lock` (`Locked`), `DnsName` (name encoding and namehash), `RefreshLookups` (`refresh` cannot be starved of gas or made to revert by a resolver), `Gas`, and under `test/fork/`: `EnrollFork` and `EnrollLiveFork` (each `enroll` refusal and `refresh` path on real Sepolia links).

## Live on Sepolia

- The hook, its pool, ntUSD and ntETH: addresses and verification links in [docs/PROOF.md](docs/PROOF.md#deployed).
- `nametag.eth`: the parent name, registered through the ENSv2 ETHRegistrar.
- The page: [nametag.hacklabs.in](https://nametag.hacklabs.in). Its MCP endpoint is `https://nametag.hacklabs.in/mcp`, a stateless Streamable HTTP server with two tools: `get_agent` and `quote_fee`.
- `steady.nametag.eth` (ERC-8004 agent 11532), `sniper.nametag.eth` (agent 11550) and `steady-2.nametag.eth` (agent 11557): the fleet agents with identities. Their records carry the account, the ENSIP-25 link, `agent-context` with the pool and hook, `agent-endpoint[mcp]`, `payment-preference` (ntUSD) and `nametag.score`. `sniper` is blocked, and its name has been pruned.
- Everything is in [deployments/sepolia.json](deployments/sepolia.json). The demo run is in [deployments/sepolia-demo.json](deployments/sepolia-demo.json).

## Limits

- Sepolia only, with test tokens. Nothing here touches mainnet.
- Labelled stand-ins are listed in SPEC.md section 6: the test tokens (ntUSD and ntETH), the seeded LP position, the scripted informed-flow bot (`mover`) and the demo fleet. Agents swap through Uniswap's PoolSwapTest contract on Sepolia, so the hook reads the swapper as `tx.origin`.
- The page's demo swaps and faucet spend from server wallets with hard caps in `server/src/runner.ts`. Demo swaps: 6 per hour and 20 per day per IP, 150 per day in all. Faucet: 1 claim per address and 3 per IP per day, 60 per day in all, with a small gas drip only for empty accounts. Names: the visitor's wallet signs each claim; 1 per address per 30 days, 2 per IP and 30 in all per day, our own labels reserved. Each wallet stops serving below a gas floor, and the page shows why. Every number about the pool, the agents and their fees is read from Sepolia, through the server's JSON API; the limit counters are the server's own.
- Grading sees one pool only. Known gaps are written up in SPEC.md section 5.
- `enroll` trusts what the ENS Universal Resolver and the ERC-8004 registry return at that moment. Both sit behind upgradeable proxies that we do not control (SPEC.md section 5). `refresh` lets anyone unenroll a name whose links have since broken.
- The unit tests use `test/utils/NametagHookHarness.sol`, which sets enrollment state directly so that pricing and grading can be tested without ENS. The fork tests use the real `enroll`.
- `test/utils/LookupDoubles.sol` holds test doubles for the Universal Resolver, a resolver and the ERC-8004 registry. They exist only to starve a lookup of gas and to send a malformed answer, which the real contracts are too cheap or too well-behaved to show. Never deployed.
- `test/utils/Routers.sol` holds two test routers: one reports its caller through `msgSender()`, the other misbehaves to prove the re-entry lock. Neither is deployed.

## License

MIT, see [LICENSE](LICENSE).
