// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// SPEC section 4 "Markout rule (grading)" with the starting parameters (W = 5, thetaBps = 30, K = 3, C = 10).
/// Liquidity is 1e22 around price 1, so a 1-token trade moves the price about 0.02% and a
/// 200-token trade about 4%.
contract GradingTest is NametagFixture {
    event Graded(bytes32 indexed node, bool toxic, int32 score, uint32 graded, uint128 allowance);
    event GradeExpired(bytes32 indexed node);

    uint256 constant W = 5;

    function setUp() public override {
        super.setUp();
        hook.enrollForTest(STEADY, steady, STEADY_ID);
    }

    // ---------------------------------------------------------------- the window

    function test_notGradedUntilAPriceAfterTheWindowExists() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        for (uint256 i; i < W; ++i) {
            _nextBlock();
            hook.checkpoint();
        }
        assertEq(hook.grade(10), 0); // blocks b+1..b+W recorded, no closing price yet
        assertEq(hook.pendingCount(), 1);

        _nextBlock();
        hook.checkpoint(); // first price after b+W: the closing price; checkpoint grades too
        assertEq(hook.pendingCount(), 0);
        assertEq(hook.agentOf(STEADY).graded, 1);
    }

    function test_benignTradeRaisesScoreAndEarnsAllowance() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _openWindow();
        // Allowance earned: amount0 / C = 1e18 / 10 = 1e17 token0 base units.
        vm.expectEmit(address(hook));
        emit Graded(STEADY, false, 1, 1, uint128(ONE / 10));
        _close();

        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.score, 1);
        assertEq(a.graded, 1);
        assertEq(a.allowance0, ONE / 10);
        assertEq(a.pending0, 0);
    }

    function test_sellBeforeAPriceDropIsToxic() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _nextBlock();
        _swap(mover, true, -int256(200 * ONE), ""); // block b+1: price falls about 4%
        for (uint256 i; i < W - 1; ++i) {
            _nextBlock(); // blocks b+2 .. b+W
            hook.checkpoint();
        }
        vm.expectEmit(address(hook));
        emit Graded(STEADY, true, -3, 1, 0);
        _close(); // block b+W+1: the closing price
        assertEq(hook.agentOf(STEADY).score, -3);
    }

    function test_buyBeforeAPriceRiseIsToxic() public {
        _swap(steady, false, -int256(ONE), _id(STEADY));
        _nextBlock();
        _swap(mover, false, -int256(200 * ONE), ""); // price rises about 4%
        _closeWindow();
        hook.grade(1);
        assertEq(hook.agentOf(STEADY).score, -3);
    }

    function test_aMoveInsideTheWindowCountsEvenIfItReverses() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _nextBlock();
        _swap(mover, true, -int256(200 * ONE), ""); // block b+1: dump
        _nextBlock();
        _swap(mover, false, -int256(204 * ONE), ""); // block b+2 opens low, then the price is restored
        _closeWindow();
        hook.grade(1);
        assertEq(hook.agentOf(STEADY).score, -3);
    }

    function test_aMoveAndReverseInsideOneBlockIsInvisible() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _nextBlock();
        hook.checkpoint(); // block b+1 opens at the post-trade price
        _swap(mover, true, -int256(200 * ONE), ""); // dump and restore within block b+1
        _swap(mover, false, -int256(204 * ONE), "");
        _closeWindow();
        hook.grade(1);
        assertEq(hook.agentOf(STEADY).score, 1);
    }

    function test_aMoveAfterTheWindowIsNotCounted() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _rollBlocks(W + 1);
        hook.checkpoint(); // closing price recorded at block b+W+1, before the dump; graded benign here
        _swap(mover, true, -int256(200 * ONE), "");
        assertEq(hook.agentOf(STEADY).score, 1);
    }

    /// The pool ends at the price a large buy pushed it to: its execution price was worse than where
    /// the pool settled, so the LPs sold token0 too cheaply. Graded against the execution price, toxic.
    function test_largeBuyThatTheMarketKeepsIsToxic() public {
        _swap(steady, false, -int256(200 * ONE), _id(STEADY));
        _closeWindow();
        hook.grade(1);
        assertEq(hook.agentOf(STEADY).score, -3);
    }

    // ---------------------------------------------------------------- who grades, how many

    function test_eachSwapGradesAtMostK() public {
        for (uint256 i; i < 5; ++i) {
            _swap(steady, true, -int256(ONE), _id(STEADY));
        }
        _rollBlocks(W + 1);
        _swap(stranger, false, -int256(ONE), ""); // anonymous flow grades too
        assertEq(hook.pendingCount(), 2);
        assertEq(hook.agentOf(STEADY).graded, 3);
        _swap(stranger, false, -int256(ONE), "");
        assertEq(hook.pendingCount(), 0);
        assertEq(hook.agentOf(STEADY).graded, 5);
    }

    function test_gradeIsPermissionlessAndStopsAtMax() public {
        for (uint256 i; i < 5; ++i) {
            _swap(steady, true, -int256(ONE), _id(STEADY));
        }
        _closeWindow(); // the closing checkpoint grades K = 3
        assertEq(hook.pendingCount(), 2);
        vm.prank(stranger);
        assertEq(hook.grade(1), 1);
        assertEq(hook.pendingCount(), 1);
        assertEq(hook.grade(5), 1);
        assertEq(hook.grade(5), 0);
    }

    /// Review finding: with only checkpoints and no swaps, trades used to expire ungraded after R blocks.
    function test_aQuietPoolStillGradesThroughCheckpoints() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _nextBlock();
        _swap(mover, true, -int256(200 * ONE), "");
        uint256 r = hook.params().R;
        for (uint256 i; i < r + 10; ++i) {
            _nextBlock();
            hook.checkpoint();
        }
        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.graded, 1);
        assertEq(a.score, -3);
    }

    function test_gradingLaterChangesNothing() public {
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _nextBlock();
        _swap(mover, true, -int256(200 * ONE), "");
        _closeWindow();
        // The price recovers long after the window: the grade is still toxic.
        _nextBlock();
        _swap(mover, false, -int256(204 * ONE), "");
        assertEq(hook.agentOf(STEADY).score, -3);
    }

    // ---------------------------------------------------------------- score and allowance

    function test_scoreIsClampedAtScoreMax() public {
        for (uint256 i; i < 9; ++i) {
            _swap(steady, true, -int256(ONE), _id(STEADY));
            _swap(steady, false, -int256(ONE), _id(STEADY));
            _closeWindow();
            hook.grade(10);
        }
        assertEq(hook.agentOf(STEADY).score, 7);
        assertEq(hook.agentOf(STEADY).graded, 18);
    }

    function test_toxicGradeClawsBackCTimesTheVolume() public {
        // Earn allowance: each benign trade adds its actual amount0 / C (C = 10).
        uint256 earned;
        for (uint256 i; i < 5; ++i) {
            earned += uint128(-_swap(steady, true, -int256(ONE), _id(STEADY)).amount0()) / 10;
            earned += uint128(_swap(steady, false, -int256(ONE), _id(STEADY)).amount0()) / 10;
        }
        _closeWindow();
        hook.grade(10);
        assertEq(hook.agentOf(STEADY).allowance0, earned);
        assertGt(earned, 9e17); // about 1 token: five sells of 1 token, five buys of about 0.997

        // A toxic 0.05-token sell claws back C x 0.05 tokens = 0.5 tokens.
        BalanceDelta d = _swap(steady, true, -int256(ONE / 20), _id(STEADY));
        uint256 traded0 = uint128(-d.amount0());
        uint128 before = hook.agentOf(STEADY).allowance0;
        _nextBlock();
        _swap(mover, true, -int256(200 * ONE), "");
        _closeWindow();
        hook.grade(1);
        assertEq(hook.agentOf(STEADY).allowance0, before - 10 * traded0);
    }

    // ---------------------------------------------------------------- properties

    /// A sell small enough that its own impact stays under theta, with no later move, is benign.
    function testFuzz_smallSellWithNoLaterMoveIsBenign(uint256 amount) public {
        amount = bound(amount, MIN_AMOUNT0, 1e19);
        _swap(steady, true, -int256(amount), _id(STEADY));
        _closeWindow();
        hook.grade(1);
        assertEq(hook.agentOf(STEADY).score, 1);
    }

    /// The same sell followed by a 4% drop inside the window is toxic.
    function testFuzz_smallSellBeforeADropIsToxic(uint256 amount, uint256 delay) public {
        amount = bound(amount, MIN_AMOUNT0, 1e19);
        delay = bound(delay, 1, W);
        _swap(steady, true, -int256(amount), _id(STEADY));
        _rollBlocks(delay);
        _swap(mover, true, -int256(200 * ONE), "");
        _closeWindow();
        hook.grade(1);
        assertEq(hook.agentOf(STEADY).score, -3);
    }

    // ---------------------------------------------------------------- helpers

    /// Records W + 1 more block-open prices, so every trade queued so far has its closing price.
    /// The last checkpoint grades up to K trades.
    function _closeWindow() internal {
        _openWindow();
        _close();
    }

    /// Records W more block-open prices: the window of a trade from the starting block is still open.
    function _openWindow() internal {
        for (uint256 i; i < W; ++i) {
            _nextBlock();
            hook.checkpoint();
        }
    }

    function _close() internal {
        _nextBlock();
        hook.checkpoint();
    }
}
