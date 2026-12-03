// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {NametagHook} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// SPEC section 1 step 1 and section 3 `checkpoint()`: the first touch of the pool in a block records
/// that block's open price, once; grading only ever reads these.
contract SnapshotsTest is NametagFixture {
    function test_firstSwapInABlockRecordsTheOpenPriceBeforeMovingIt() public {
        assertEq(hook.snapCount(), 0);
        _swap(mover, true, -int256(100 * ONE), "");
        assertEq(hook.snapCount(), 1);
        NametagHook.Snap memory s = hook.snapshotAt(0);
        assertEq(s.blockNumber, block.number);
        assertEq(s.sqrtPriceX96, SQRT_PRICE_1_1); // the price before the swap
        assertLt(_sqrtPrice(), SQRT_PRICE_1_1); // the swap moved the price down
    }

    function test_laterSwapsInTheSameBlockDoNotSnapshotAgain() public {
        _swap(mover, true, -int256(100 * ONE), "");
        _swap(mover, true, -int256(100 * ONE), "");
        assertEq(hook.snapCount(), 1);
        assertEq(hook.snapshotAt(0).sqrtPriceX96, SQRT_PRICE_1_1);
    }

    function test_nextBlockRecordsThePriceTheLastBlockLeft() public {
        _swap(mover, true, -int256(100 * ONE), "");
        uint160 afterFirst = _sqrtPrice();
        _nextBlock();
        _swap(mover, false, -int256(10 * ONE), "");
        assertEq(hook.snapCount(), 2);
        assertEq(hook.snapshotAt(1).sqrtPriceX96, afterFirst);
        assertEq(hook.snapshotAt(1).blockNumber, block.number);
    }

    function test_checkpointRecordsOncePerBlock() public {
        hook.checkpoint();
        assertEq(hook.snapCount(), 1);
        hook.checkpoint();
        assertEq(hook.snapCount(), 1);
        _swap(mover, true, -int256(ONE), ""); // same block: no new snapshot
        assertEq(hook.snapCount(), 1);
        _nextBlock();
        hook.checkpoint();
        assertEq(hook.snapCount(), 2);
    }

    function test_ringBufferOverwritesTheOldest() public {
        uint256 r = hook.params().R;
        for (uint256 i; i < r + 2; ++i) {
            hook.checkpoint();
            _nextBlock();
        }
        assertEq(hook.snapCount(), r + 2);
        assertEq(hook.snapshotAt(0).blockNumber, 0); // overwritten: reads as empty
        assertEq(hook.snapshotAt(1).blockNumber, 0);
        assertGt(hook.snapshotAt(2).blockNumber, 0);
        assertEq(hook.snapshotAt(r + 2).blockNumber, 0); // not recorded yet
    }

    function test_anonymousSwapPaysTheAnonFee() public {
        assertEq(_swapFee(stranger, true, -int256(ONE), ""), FEE_ANON);
        assertEq(_swapFee(stranger, false, int256(ONE), ""), FEE_ANON);
    }
}
