// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// SPEC section 1 steps 2, 5, 6, 7 and section 4 "Who is swapping" and "Tiers".
contract PricingTest is NametagFixture {
    using StateLibrary for IPoolManager;

    event SwapPriced(bytes32 indexed node, uint8 tier, uint24 fee, uint128 amount0);

    function setUp() public override {
        super.setUp();
        hook.enrollForTest(STEADY, steady, STEADY_ID);
    }

    // ---------------------------------------------------------------- who is swapping

    function test_enrolledAgentSwappingAsItselfPaysProbation() public {
        assertEq(_swapFee(steady, true, -int256(ONE), _id(STEADY)), FEE_BASE);
        assertEq(_swapFee(steady, false, -int256(ONE), _id(STEADY)), FEE_BASE);
    }

    function test_copiedHookDataFromAnotherAccountPricesAnonAndChangesNothing() public {
        assertEq(_swapFee(stranger, true, -int256(ONE), _id(STEADY)), FEE_ANON);
        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.pending0, 0);
        assertEq(a.graded, 0);
        assertEq(hook.pendingCount(), 0);
    }

    function test_unenrolledOrUnknownNodePricesAnon() public {
        assertEq(_swapFee(sniper, true, -int256(ONE), _id(SNIPER)), FEE_ANON);
        hook.unenrollForTest(STEADY);
        assertEq(_swapFee(steady, true, -int256(ONE), _id(STEADY)), FEE_ANON);
    }

    function test_malformedHookDataPricesAnonWithoutReverting() public {
        assertEq(_swapFee(steady, true, -int256(ONE), hex"1234"), FEE_ANON);
        // Extra bytes after the node are ignored: the first word is the node.
        assertEq(_swapFee(steady, true, -int256(ONE), abi.encode(STEADY, uint256(7))), FEE_BASE);
    }

    function test_allowlistedRouterBindsItsMsgSenderNotTxOrigin() public {
        // Agent calls the allowlisted router while tx.origin is someone else: identity applies.
        vm.prank(steady, stranger);
        vm.recordLogs();
        msRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
        assertEq(_feeFromLogs(vm.getRecordedLogs()), FEE_BASE);

        // Someone else calls the router with the agent as tx.origin: msgSender wins, so ANON.
        vm.prank(stranger, steady);
        vm.recordLogs();
        msRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
        assertEq(_feeFromLogs(vm.getRecordedLogs()), FEE_ANON);
    }

    // ---------------------------------------------------------------- events and queue

    function test_swapPricedCarriesTheActualAmount0() public {
        // Exact output of token0 (oneForZero): amount0 is exactly the requested output.
        vm.expectEmit(address(hook));
        emit SwapPriced(STEADY, uint8(NametagHook.Tier.PROBATION), FEE_BASE, uint128(2 * ONE));
        _swap(steady, false, int256(2 * ONE), _id(STEADY));

        vm.expectEmit(address(hook));
        emit SwapPriced(bytes32(0), uint8(NametagHook.Tier.ANON), FEE_ANON, uint128(3 * ONE));
        _swap(stranger, true, -int256(3 * ONE), "");
    }

    function test_identitySwapsAreQueuedAnonSwapsAreNot() public {
        _swap(stranger, true, -int256(ONE), "");
        assertEq(hook.pendingCount(), 0);

        BalanceDelta d = _swap(steady, true, -int256(5 * ONE), _id(STEADY));
        assertEq(hook.pendingCount(), 1);
        assertEq(hook.agentOf(STEADY).pending0, uint128(-d.amount0()));
        assertEq(hook.agentOf(STEADY).pending0, 5 * ONE);

        _swap(steady, false, int256(ONE), _id(STEADY));
        assertEq(hook.pendingCount(), 2);
        assertEq(hook.agentOf(STEADY).pending0, 6 * ONE);
    }

    function test_tradesBelowTheMinimumArePricedAnonAndNeverQueued() public {
        // 10 wei and 1e14 (below MIN_AMOUNT0 = 1e15): rounding would make such trades look benign, so
        // they are not graded, and an ungraded trade gets no identity discount.
        vm.expectEmit(address(hook));
        emit SwapPriced(bytes32(0), uint8(NametagHook.Tier.ANON), FEE_ANON, 10);
        _swap(steady, true, -10, _id(STEADY));
        assertEq(_swapFee(steady, true, -1e14, _id(STEADY)), FEE_ANON);
        assertEq(hook.pendingCount(), 0);
        assertEq(hook.agentOf(STEADY).pending0, 0);
        assertEq(_swapFee(steady, true, -int256(uint256(MIN_AMOUNT0)), _id(STEADY)), FEE_BASE);
        assertEq(hook.pendingCount(), 1);
    }

    function test_quoteMatchesTheSwapTier() public view {
        (NametagHook.Tier t, uint24 fee) = hook.quote(STEADY, ONE);
        assertEq(uint8(t), uint8(NametagHook.Tier.PROBATION));
        assertEq(fee, FEE_BASE);
        (t, fee) = hook.quote(SNIPER, ONE);
        assertEq(uint8(t), uint8(NametagHook.Tier.ANON));
        assertEq(fee, FEE_ANON);
    }

    // ---------------------------------------------------------------- LP fees

    /// Worked example: exact input of 1 token0 (1e18 base units) with ample liquidity pays
    /// 1e18 x fee / 1e6 to the LPs: 1e16 at ANON (1.00%), 3e15 at PROBATION (0.30%).
    function test_lpsEarnTheTierFee() public {
        assertApproxEqAbs(_lpEarned0(stranger, ""), 1e16, 1);
        assertApproxEqAbs(_lpEarned0(steady, _id(STEADY)), 3e15, 1);
    }

    function _lpEarned0(address who, bytes memory hookData) internal returns (uint256) {
        (uint256 before0,) = manager.getFeeGrowthGlobals(poolId);
        uint128 liquidity = manager.getLiquidity(poolId);
        _swap(who, true, -int256(ONE), hookData);
        (uint256 after0,) = manager.getFeeGrowthGlobals(poolId);
        return (after0 - before0) * liquidity >> 128;
    }
}
