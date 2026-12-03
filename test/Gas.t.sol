// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "v4-core/src/types/PoolOperation.sol";

import {NametagFixture} from "./utils/NametagFixture.sol";

/// Whole-swap gas (PoolSwapTest -> PoolManager -> hook) per case, next to the same swap in a plain
/// 0.30% pool with no hook. The difference is the hook's cost. Run with `forge test --match-contract GasTest -vv`.
/// The bounds are regression guards, not targets.
contract GasTest is NametagFixture {
    PoolKey plain;

    function setUp() public override {
        super.setUp();
        hook.enrollForTest(STEADY, steady, STEADY_ID);
        plain = PoolKey(currency0, currency1, 3_000, TICK_SPACING, IHooks(address(0)));
        manager.initialize(plain, SQRT_PRICE_1_1);
        lpRouter.modifyLiquidity(
            plain,
            ModifyLiquidityParams({tickLower: -60_000, tickUpper: 60_000, liquidityDelta: LIQUIDITY, salt: 0}),
            ""
        );
        // Warm both pools so neither measurement pays first-touch costs the other does not.
        _swapKey(plain, stranger, "");
        _swap(stranger, true, -int256(ONE), "");
        _nextBlock();
    }

    function test_gasPerCase() public {
        uint256 base = _measure(plain, stranger, "");
        uint256 anonFirst = _measureHook(stranger, ""); // first touch in the block: records the snapshot
        uint256 anonSame = _measureHook(stranger, "");
        uint256 probation = _measureHook(steady, _id(STEADY)); // identity: queues the trade
        for (uint256 i; i < 2; ++i) {
            _swap(steady, true, -int256(ONE), _id(STEADY));
        }
        _rollBlocks(6);
        uint256 grading3 = _measureHook(stranger, ""); // grades K = 3 queued trades

        console2.log("plain 0.30% pool, no hook  ", base);
        console2.log("anon, first in block       ", anonFirst);
        console2.log("anon, same block           ", anonSame);
        console2.log("identity swap (PROBATION)  ", probation);
        console2.log("anon swap grading 3 trades ", grading3);

        // Measured 2026-12-04 00:12 IST, after the review fixes, in one test transaction (later swaps see
        // some warm storage):
        // +42.7k, +16.1k, +127.7k, +139.6k over the plain pool.
        assertLt(anonFirst - base, 60_000);
        assertLt(anonSame - base, 30_000);
        assertLt(probation - base, 150_000);
        assertLt(grading3 - base, 180_000);
    }

    function _measureHook(address who, bytes memory hookData) internal returns (uint256) {
        return _measure(key, who, hookData);
    }

    function _measure(PoolKey memory k, address who, bytes memory hookData) internal returns (uint256 used) {
        vm.prank(who, who);
        uint256 g = gasleft();
        swapRouter.swap(k, _params(true, -int256(ONE)), PoolSwapTest.TestSettings(false, false), hookData);
        used = g - gasleft();
    }

    function _swapKey(PoolKey memory k, address who, bytes memory hookData) internal {
        vm.prank(who, who);
        swapRouter.swap(k, _params(true, -int256(ONE)), PoolSwapTest.TestSettings(false, false), hookData);
    }
}
