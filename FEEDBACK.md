# Uniswap v4: developer feedback from building Nametag

Nametag is a v4 hook on Sepolia that prices each swap from the swapper's ENS agent identity and its graded record: `beforeInitialize`, `beforeSwap` with `OVERRIDE_FEE_FLAG`, and `afterSwap`. These are the places where v4, its template or its docs cost us time while building it. Most were hit in this repo. Two were found while reading the pinned source before writing the deploy script, and say so: section 1, and the first bullet of section 2. The file and line each one touched are linked where there is one.

Versions:
- v4-core `a7cf038`, v4-periphery `eeb3eff`, OpenZeppelin uniswap-hooks `e59fe72` and hookmate `33408fb`: the submodules pinned by `uniswapfoundation/v4-template`, checked on 2026-12-03
- solc 0.8.30 and evm `cancun`, as the template sets them; Foundry 1.9.0
- Sepolia's PoolManager, PositionManager, PoolSwapTest, StateView and Permit2, at the addresses on the v4 deployments page

## 1. A failed pool initialization looks like success through PositionManager

Found while reading the source. `PositionManager.initializePool(key, sqrtPriceX96)` wraps `poolManager.initialize` in `try/catch` and returns `type(int24).max` when it fails (`v4-periphery/src/base/PoolInitializer_v4.sol:13-19` at `eeb3eff`). The template creates the pool and mints the first position in one `multicall`, and that pattern ignores the return value. If the hook's `beforeInitialize` refuses the key (ours reverts `WrongPool` for a wrong tick spacing, a static fee or a second pool), the multicall's first call returns quietly. The mint that follows then reverts with `PoolNotInitialized()`, which points away from the hook's own error.

What we did: after the multicall, [`script/Deploy.s.sol`](script/Deploy.s.sol) checks that the pool exists at the start price and that the hook bound it, before writing any address down.

Suggestion: document the `try/catch` on `initializePool` and its sentinel, and have the template check the return value or `getSlot0` after the multicall.

## 2. The template and the docs disagree with the source they pin

- Found while reading the source. The v4-template's `main` builds the pool-creation call as `abi.encodeWithSelector(positionManager.initializePool.selector, poolKey, startingPrice, hookData)` (`script/01_CreatePoolAndAddLiquidity.s.sol:69`, read 2026-12-04). `initializePool` takes two arguments, `(PoolKey, uint160)`, both at the pinned `eeb3eff` and on v4-periphery `main`. `encodeWithSelector` is not type-checked and the decoder ignores the extra bytes, so the call compiles and runs, and `hookData` is silently dropped. It reads as if hook data reaches `beforeInitialize` through this path; it never does. Our deploy script passes the two arguments.
- The HookMiner import path in the docs, `v4-periphery/src/utils/HookMiner.sol`, returns 404 on v4-periphery `main`, where only `test/shared/HookMiner.sol` exists. The pinned submodule still has the `src/utils` path, so the template builds, but a project that bumps the submodule loses the file.
- `SwapParams` lives in `v4-core/src/types/PoolOperation.sol` at `a7cf038`, not on `IPoolManager`, where older guides import it from.
- There are two `LiquidityAmounts` with the same name: `v4-periphery/src/libraries/LiquidityAmounts.sol` and `v4-core/test/utils/LiquidityAmounts.sol`. The template imports the test copy.

Suggestion: generate the guides' snippets from the template at its pinned commits, and name the commit each guide was checked against.

## 3. The msg.sender guide's sample hook is unsafe as written

The guide "Accessing msg.sender using a hook" (developers.uniswap.org, read 2026-12-03) has a sample whose `_beforeSwap` never reads its `verifiedRouters` mapping, and whose `addRouter` and `removeRouter` have no access control. Anyone could add a router that answers `msgSender()` with any address, and the hook would believe it.

Two related facts we had to find by calling the contracts:
- Sepolia's `PoolSwapTest` (0x9b6b46e2…) does not implement `msgSender()`: `eth_call` of `0xd737d0c7` reverts with empty data.
- The three Universal Routers on Sepolia return `0x0` from `msgSender()` outside a call, with no revert.

So a hook cannot learn the swapper from `PoolSwapTest`, and it has to treat a zero answer from a router as "unknown". Nametag reads `msgSender()` only from routers fixed in its constructor, with no setter, and otherwise uses `tx.origin` ([`_identify`](src/NametagHook.sol)).

Suggestion: fix the sample (an owner check on the setters, and `require(verifiedRouters[sender])` in `_beforeSwap`), and state which deployed routers implement `msgSender()`.

## 4. Gas estimates are wrong for hooks with per-block state

Nametag records the block-open price on the first swap or `checkpoint` of each block, and grades queued trades when a window closes. A node estimates gas on top of the latest block. If that block already holds the snapshot, the estimate skips the snapshot write and the grading. The transaction then lands in the next block, does both, and runs out of gas.
- On Sepolia, a `checkpoint` estimated at 48,198 gas used all of it; the same call that succeeded used 176,008.
- Two demo swaps failed the same way.

The fix was a margin on every hook call ([`docs/PROBLEM_LOG.md`](docs/PROBLEM_LOG.md)).

Suggestion: the hooks docs could warn that `eth_estimateGas` is unreliable for any hook whose cost depends on being first in a block, which covers TWAP-style hooks, per-block fees and snapshot hooks, and recommend a margin or a dry run with the next block's state.

## 5. Hook reverts are hard to read on an explorer

A revert in a hook reaches the swapper wrapped: `WrappedError(address target, bytes4 selector, bytes reason, bytes details)` around the hook's own error, with `HookCallFailed()` as the details. Etherscan shows a failed transaction with no reason. To show our `AgentBlocked(node)` refusal, we replay the call at the block before it and decode two layers ([`agents/src/pool.ts`](agents/src/pool.ts) `decodeRevert`).

Suggestion: a short section in the hooks docs on decoding `WrappedError`, with a viem or cast example, would help every hook that refuses swaps on purpose.

## 6. The deployments page has three Universal Routers on Sepolia and does not say which is current

The v4 deployments page lists three Universal Router addresses on Sepolia: 2.1.2, 2.1.1 and one with no version label. It marks none as current; only the Trading API's supported-chains page names one, 2.1.2. Our hook's router allowlist is immutable, so we had to choose before deploying, and we put all three on it.

Suggestion: mark the current router per chain, and say whether the older ones still work.

## 7. The template's Permit2 approvals are unlimited

The template's `LiquidityHelpers.tokenApprovals` approves Permit2 for `type(uint256).max`, and approves the PositionManager on Permit2 for `type(uint160).max` with expiry `type(uint48).max`. Our deploy script followed it, so the deployer's approval for its own test tokens is still open ([`docs/PROOF.md`](docs/PROOF.md), Honest limits). For a script that people copy to mainnet, bounded amounts and a short expiry are a better default.

Suggestion: approve the amounts the mint needs, with an expiry of an hour.

