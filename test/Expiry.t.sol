// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {NametagHook} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// SPEC section 4, markout rule: a trade whose window has left the ring buffer is dropped ungraded,
/// and its volume is clawed back from the allowance. To force that, this suite runs a hook with a tiny
/// buffer and one grade per touch: W = 1, R = 3 (the minimum, W + 2), K = 1.
contract ExpiryTest is NametagFixture {
    event GradeExpired(bytes32 indexed node);

    uint256 constant TRADE = 1e16; // 0.01 token (18 decimals)

    function defaultParams() internal pure override returns (NametagHook.Params memory p) {
        p = super.defaultParams();
        p.W = 1;
        p.R = 3;
        p.K = 1;
    }

    function setUp() public override {
        super.setUp();
        hook.enrollForTest(STEADY, steady, STEADY_ID);
    }

    function test_tradeThatFallsOutOfTheBufferExpiresAndLosesAllowance() public {
        for (uint256 i; i < 3; ++i) {
            _swap(steady, true, -int256(TRADE), _id(STEADY)); // block b, snapshot s
        }
        _nextBlock();
        hook.checkpoint(); // s+1 at b+1: no closing price yet (needs a block after b+W)
        assertEq(hook.agentOf(STEADY).graded, 0);

        _nextBlock();
        hook.checkpoint(); // s+2 at b+2: closes the window; K = 1 grades the first trade, benign
        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.graded, 1);
        assertEq(a.allowance0, TRADE / 10); // amount0 / C

        _nextBlock();
        vm.expectEmit(address(hook));
        emit GradeExpired(STEADY);
        hook.checkpoint(); // s+3: snapshot s is overwritten (4 > R), so the second trade expires

        a = hook.agentOf(STEADY);
        assertEq(a.graded, 1); // not graded
        assertEq(a.score, 1); // no reward, no penalty
        assertEq(a.allowance0, 0); // clawed back: min(allowance, C x amount0)
        assertEq(a.pending0, TRADE); // one trade still queued, and about to expire too
    }
}
