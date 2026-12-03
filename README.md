# Nametag

A Uniswap v4 hook that prices every swap by who is swapping. Agents that trade under an ENS name, linked both ways to an ERC-8004 registry entry, pay less once the pool has graded their past trades as harmless to its liquidity providers. Unknown flow pays the most. Agents whose trades keep hurting LPs are refused on chain, and the fee difference goes to the LPs.

Built during ETHGlobal Agentic Markets (December 2026). Sepolia testnet only.

**Status: module 2 of 6.** The hook (`src/NametagHook.sol`) and the test token (`src/TestToken.sol`) are tested locally and on a Sepolia fork. Identity is live on Sepolia: the parent name `nametag.eth` and the first agent, `steady.nametag.eth`, which resolves to its account and is linked both ways to ERC-8004 agent 11532. The hook and pool are not deployed yet (module 3). The rest lands module by module (see docs/BUILD_PLAN.md).

## How it works

Every swap through the Nametag pool:

1. names an ENS node in `hookData`, or nothing (anonymous);
2. counts as that agent only if the account submitting the swap is the one the name was enrolled to;
3. reverts `AgentBlocked(node)` if that agent is blocked;
4. grades a few earlier agent trades whose window has closed, by comparing each trade's execution price with the pool's block-open prices over the following blocks;
5. pays a fee by tier: anonymous 1.00%, enrolled 0.30%, a good record 0.05% (within an allowance earned by benign volume);
6. sends that fee to the pool's LPs.

A keeper mirrors each agent's score into its ENS record and replaces blocked fleet agents with a clone of the best-graded one. Visitors can claim a subname, enroll it and swap from their own wallet.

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

`npm run ens:setup` is what created `nametag.eth` and `steady.nametag.eth` on Sepolia. It writes to chain, so it needs a funded Sepolia key in `.env` (copy `.env.example`). It is idempotent, and you do not need to run it to check anything here.

What the Solidity tests cover, by file: `PoolBinding` (one pool, `WrongPool`), `Snapshots` (block-open prices), `Pricing` and `Tiers` (who is swapping, fee tiers, LP fees), `Grading` (markouts, allowance), `Blocking` (`AgentBlocked`, `PreviouslyBlocked`, `NotTheAccount`, the swap that blocks its own agent), `Lock` (`Locked`), `DnsName` (name encoding and namehash), `RefreshLookups` (`refresh` cannot be starved of gas or made to revert by a resolver), `Gas`, and under `test/fork/`: `EnrollFork` and `EnrollLiveFork` (each `enroll` refusal and `refresh` path on real Sepolia links).

## Live on Sepolia

- `nametag.eth`: the parent name, registered through the ENSv2 ETHRegistrar.
- `steady.nametag.eth`: the first fleet agent. Its records carry its account, the ENSIP-25 link to ERC-8004 agent 11532, `agent-context` and `agent-endpoint[mcp]`. The ERC-8004 entry names it back in its `ens` metadata.
- Addresses and the setup block: [deployments/sepolia.json](deployments/sepolia.json).

## Limits

- Sepolia only, with test tokens. Nothing here touches mainnet.
- Labelled stand-ins are listed in SPEC.md section 6: the test tokens, the seeded LP position, the scripted informed-flow bot and the demo fleet.
- Grading sees one pool only. Known gaps are written up in SPEC.md section 5.
- `enroll` trusts what the ENS Universal Resolver and the ERC-8004 registry return at that moment. Both sit behind upgradeable proxies that we do not control (SPEC.md section 5). `refresh` lets anyone unenroll a name whose links have since broken.
- The unit tests use `test/utils/NametagHookHarness.sol`, which sets enrollment state directly so that pricing and grading can be tested without ENS. The fork tests use the real `enroll`.
- `test/utils/LookupDoubles.sol` holds test doubles for the Universal Resolver, a resolver and the ERC-8004 registry. They exist only to starve a lookup of gas and to send a malformed answer, which the real contracts are too cheap or too well-behaved to show. Never deployed.
- `test/utils/Routers.sol` holds two test routers: one reports its caller through `msgSender()`, the other misbehaves to prove the re-entry lock. Neither is deployed.

## License

MIT, see [LICENSE](LICENSE).
