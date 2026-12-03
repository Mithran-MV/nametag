# Nametag

A Uniswap v4 hook that prices every swap by who is swapping. Agents that trade under an ENS name, linked both ways to an ERC-8004 registry entry, pay less once the pool has graded their past trades as harmless to its liquidity providers. Unknown flow pays the most. Agents whose trades keep hurting LPs are refused on chain, and the fee difference goes to the LPs.

Built during ETHGlobal Agentic Markets (December 2026). Sepolia testnet only.

**Status: module 1 of 6.** The hook core (`src/NametagHook.sol`) and the test token (`src/TestToken.sol`) exist and are tested locally. Nothing is deployed yet. The rest lands module by module (see docs/BUILD_PLAN.md).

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

Needs [Foundry](https://getfoundry.sh) (tested with forge 1.9.0, stable) and git. No keys, RPC or network access: the tests run against a local v4 PoolManager deployed from its canonical bytecode.

```bash
git clone --recurse-submodules https://github.com/Mithran-MV/nametag.git
cd nametag
forge test
```

If you cloned without `--recurse-submodules`, run `git submodule update --init --recursive` first. Dependency pins (v4-core, v4-periphery, OpenZeppelin, forge-std, hookmate) are listed in [docs/FACTS.md](docs/FACTS.md).

What the tests cover, by file: `PoolBinding` (one pool, `WrongPool`), `Snapshots` (block-open prices), `Pricing` and `Tiers` (who is swapping, fee tiers, LP fees), `Grading` (markouts, allowance), `Blocking` (`AgentBlocked`, `PreviouslyBlocked`, the swap that blocks its own agent), `Lock` (`Locked`), `Gas`.

## Limits

- Sepolia only, with test tokens. Nothing here touches mainnet.
- Labelled stand-ins are listed in SPEC.md section 6: the test tokens, the seeded LP position, the scripted informed-flow bot and the demo fleet.
- Grading sees one pool only. Known gaps are written up in SPEC.md section 5.
- Enrollment in module 1 is test-only: `test/utils/NametagHookHarness.sol` sets enrollment state directly. The public `enroll`, with its ENS and ERC-8004 checks, arrives in module 2.
- `test/utils/Routers.sol` holds two test routers: one reports its caller through `msgSender()`, the other misbehaves to prove the re-entry lock. Neither is deployed.

## License

MIT, see [LICENSE](LICENSE).
