// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// SPEC section 3: a transient lock held from `beforeSwap` to `afterSwap`. `grade` and `checkpoint`
/// (and `enroll` and `refresh`) revert `Locked()` inside a swap. The only code that can run there is an allowlisted router's
/// `msgSender()`, so a misbehaving allowlisted router is the test.
contract LockTest is NametagFixture {
    function setUp() public override {
        super.setUp();
        hook.enrollForTest(STEADY, steady, STEADY_ID);
    }

    function test_revertsLocked_gradeCalledInsideASwap() public {
        reRouter.setReentry(address(hook), abi.encodeCall(NametagHook.grade, (1)));
        vm.prank(steady, steady);
        vm.expectRevert(_hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagHook.Locked.selector)));
        reRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
    }

    function test_revertsLocked_checkpointCalledInsideASwap() public {
        reRouter.setReentry(address(hook), abi.encodeCall(NametagHook.checkpoint, ()));
        vm.prank(steady, steady);
        vm.expectRevert(_hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagHook.Locked.selector)));
        reRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
    }

    function test_revertsLocked_enrollCalledInsideASwap() public {
        reRouter.setReentry(address(hook), abi.encodeCall(NametagHook.enroll, (hex"0365746800", steady, STEADY_ID)));
        vm.prank(steady, steady);
        vm.expectRevert(_hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagHook.Locked.selector)));
        reRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
    }

    function test_revertsLocked_refreshCalledInsideASwap() public {
        reRouter.setReentry(address(hook), abi.encodeCall(NametagHook.refresh, (STEADY)));
        vm.prank(steady, steady);
        vm.expectRevert(_hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagHook.Locked.selector)));
        reRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
    }

    function test_lockIsReleasedAfterEverySwapInTheSameTransaction() public {
        // A test function is one transaction, so transient storage persists across these calls.
        _swap(steady, true, -int256(ONE), _id(STEADY));
        _swap(stranger, false, -int256(ONE), "");
        hook.grade(1);
        hook.checkpoint();
        _swap(steady, true, -int256(ONE), _id(STEADY));
        hook.grade(1);
    }

    function test_reentryRouterWithoutReentryIsAnOrdinaryRouter() public {
        vm.prank(steady, steady);
        vm.recordLogs();
        reRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
        assertEq(_feeFromLogs(vm.getRecordedLogs()), FEE_BASE);
    }
}
