# Nametag

A Uniswap v4 hook that prices every swap by who is swapping. Agents that trade under an ENS name, linked both ways to an ERC-8004 registry entry, pay less once the pool has graded their past trades as harmless to its liquidity providers. Unknown flow pays the most. Agents whose trades keep hurting LPs are refused on chain, and the fee difference goes to the LPs.

Built during ETHGlobal Agentic Markets (December 2026). Sepolia testnet only.

**Status: module 3 of 6.** The hook, its pool and two test tokens are deployed on Sepolia, with source verified on Etherscan and Sourcify. The demo fleet has traded through it: a swap at each fee tier, an agent blocked after two toxic trades and then refused on chain, and the keeper mirroring each score into the agent's ENS record. Every transaction is linked in [docs/PROOF.md](docs/PROOF.md). Next come the live page and its MCP endpoint (module 4), then the simulation (module 5); see docs/BUILD_PLAN.md.

## How it works

Every swap through the Nametag pool:

1. names an ENS node in `hookData`, or nothing (anonymous);
2. counts as that agent only if the account submitting the swap is the one the name was enrolled to;
3. reverts `AgentBlocked(node)` if that agent is blocked;
4. grades a few earlier agent trades whose window has closed, by comparing each trade's execution price with the pool's block-open prices over the following blocks;
5. pays a fee by tier: anonymous 1.00%, enrolled 0.30%, a good record 0.05% (within an allowance earned by benign volume);
6. sends that fee to the pool's LPs.

A keeper mirrors each agent's score into its ENS record and prunes a blocked fleet agent's name. Regrowing the fleet from its best-graded agent (a clone such as `steady-2`) comes with the live server in module 4. A blocked agent can still swap without naming itself, at the anonymous 1.00% fee, like anyone else. Visitors can claim a subname, enroll it and swap from their own wallet.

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

The TypeScript side (ENS setup and its helpers) has its own tests:

```bash
npm ci
npm run test:ts
npm run typecheck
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

Fleet and keeper keys are derived from the deployer key (`ens/src/keys.ts`), or read from `NAMETAG_KEY_<LABEL>` where the deployer key must not be present. Each agent has a per-swap, daily-count and daily-notional cap in `agents/src/caps.ts`.

What the Solidity tests cover, by file: `PoolBinding` (one pool, `WrongPool`), `Snapshots` (block-open prices), `Pricing` and `Tiers` (who is swapping, fee tiers, LP fees), `Grading` (markouts, allowance), `Blocking` (`AgentBlocked`, `PreviouslyBlocked`, `NotTheAccount`, the swap that blocks its own agent), `Lock` (`Locked`), `DnsName` (name encoding and namehash), `RefreshLookups` (`refresh` cannot be starved of gas or made to revert by a resolver), `Gas`, and under `test/fork/`: `EnrollFork` and `EnrollLiveFork` (each `enroll` refusal and `refresh` path on real Sepolia links).

## Live on Sepolia

- The hook, its pool, ntUSD and ntETH: addresses and verification links in [docs/PROOF.md](docs/PROOF.md#deployed).
- `nametag.eth`: the parent name, registered through the ENSv2 ETHRegistrar.
- `steady.nametag.eth` (ERC-8004 agent 11532) and `sniper.nametag.eth` (agent 11550): the fleet agents with identities. Their records carry the account, the ENSIP-25 link, `agent-context` with the pool and hook, `agent-endpoint[mcp]`, `payment-preference` (ntUSD) and `nametag.score`. `sniper` is blocked, and its name has been pruned.
- Everything is in [deployments/sepolia.json](deployments/sepolia.json). The demo run is in [deployments/sepolia-demo.json](deployments/sepolia-demo.json).

## Limits

- Sepolia only, with test tokens. Nothing here touches mainnet.
- Labelled stand-ins are listed in SPEC.md section 6: the test tokens (ntUSD and ntETH), the seeded LP position, the scripted informed-flow bot (`mover`) and the demo fleet. Agents swap through Uniswap's PoolSwapTest contract on Sepolia, so the hook reads the swapper as `tx.origin`.
- Grading sees one pool only. Known gaps are written up in SPEC.md section 5.
- `enroll` trusts what the ENS Universal Resolver and the ERC-8004 registry return at that moment. Both sit behind upgradeable proxies that we do not control (SPEC.md section 5). `refresh` lets anyone unenroll a name whose links have since broken.
- The unit tests use `test/utils/NametagHookHarness.sol`, which sets enrollment state directly so that pricing and grading can be tested without ENS. The fork tests use the real `enroll`.
- `test/utils/LookupDoubles.sol` holds test doubles for the Universal Resolver, a resolver and the ERC-8004 registry. They exist only to starve a lookup of gas and to send a malformed answer, which the real contracts are too cheap or too well-behaved to show. Never deployed.
- `test/utils/Routers.sol` holds two test routers: one reports its caller through `msgSender()`, the other misbehaves to prove the re-entry lock. Neither is deployed.

## License

MIT, see [LICENSE](LICENSE).
