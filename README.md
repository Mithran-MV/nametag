# Nametag

A Uniswap v4 hook that prices every swap by who is swapping. Agents that trade under an ENS name, linked both ways to an ERC-8004 registry entry, pay less once the pool has graded their past trades as harmless to its liquidity providers. Unknown flow pays the most. Agents whose trades keep hurting LPs are refused on chain, and the fee difference goes to the LPs.

Built during ETHGlobal Agentic Markets (December 2026). Sepolia testnet only.

**Status: planning.** This repo holds the specification and research so far. No contract or app code exists yet; it lands module by module (see docs/BUILD_PLAN.md).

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

Nothing to run yet. Module 1 adds the Foundry project and its tests; this section will then list the exact commands.

## Limits

- Sepolia only, with test tokens. Nothing here touches mainnet.
- Labelled stand-ins are listed in SPEC.md section 6: the test tokens, the seeded LP position, the scripted informed-flow bot and the demo fleet.
- Grading sees one pool only. Known gaps are written up in SPEC.md section 5.

## License

MIT, see [LICENSE](LICENSE).
