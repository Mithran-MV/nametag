// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {NametagHook} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// Enrollment bookkeeping behind `enroll` (SPEC section 3): one node per account, re-enrolling the
/// same identity keeps its record, a new account for a node starts a new record.
/// The ENS and ERC-8004 checks are module 2; here the test harness calls the bookkeeping directly.
contract EnrollmentTest is NametagFixture {
    event Enrolled(bytes32 indexed node, address indexed account, uint256 agentId);
    event Unenrolled(bytes32 indexed node);

    function test_enrollRecordsTheIdentity() public {
        vm.expectEmit(address(hook));
        emit Enrolled(STEADY, steady, STEADY_ID);
        hook.enrollForTest(STEADY, steady, STEADY_ID);

        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.account, steady);
        assertEq(a.agentId, STEADY_ID);
        assertTrue(a.enrolled);
        assertFalse(a.blocked);
        assertEq(a.score, 0);
        assertEq(a.graded, 0);
        assertEq(hook.nodeOf(steady), STEADY);
    }

    function test_reEnrollSameIdentityKeepsTheRecord() public {
        hook.enrollForTest(STEADY, steady, STEADY_ID);
        uint256 idx = hook.nodeToIdx(STEADY);
        hook.unenrollForTest(STEADY);
        assertFalse(hook.agentOf(STEADY).enrolled);
        hook.enrollForTest(STEADY, steady, STEADY_ID);
        assertEq(hook.nodeToIdx(STEADY), idx);
        assertTrue(hook.agentOf(STEADY).enrolled);
    }

    function test_oneNodePerAccount() public {
        hook.enrollForTest(STEADY, steady, STEADY_ID);
        vm.expectEmit(address(hook));
        emit Unenrolled(STEADY);
        hook.enrollForTest(SNIPER, steady, STEADY_ID);
        assertFalse(hook.agentOf(STEADY).enrolled);
        assertTrue(hook.agentOf(SNIPER).enrolled);
        assertEq(hook.nodeOf(steady), SNIPER);
    }

    function test_newAccountForANodeStartsANewRecord() public {
        hook.enrollForTest(STEADY, steady, STEADY_ID);
        uint256 idx = hook.nodeToIdx(STEADY);
        hook.enrollForTest(STEADY, sniper, SNIPER_ID);
        assertEq(hook.nodeToIdx(STEADY), idx + 1);
        assertEq(hook.agentOf(STEADY).account, sniper);
        assertEq(hook.nodeOf(steady), bytes32(0));
        assertEq(hook.nodeOf(sniper), STEADY);
    }

    function test_unenrollKeepsTheRecordAndFreesTheAccount() public {
        hook.enrollForTest(STEADY, steady, STEADY_ID);
        vm.expectEmit(address(hook));
        emit Unenrolled(STEADY);
        hook.unenrollForTest(STEADY);
        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertFalse(a.enrolled);
        assertEq(a.account, steady);
        assertEq(hook.nodeOf(steady), bytes32(0));
    }

    function test_zeroNodeOrAccountReverts() public {
        vm.expectRevert(NametagHook.NameNotResolved.selector);
        hook.enrollForTest(bytes32(0), steady, STEADY_ID);
        vm.expectRevert(NametagHook.NameNotResolved.selector);
        hook.enrollForTest(STEADY, address(0), STEADY_ID);
    }

    function test_unknownNodeHasNoRecord() public view {
        NametagHook.AgentInfo memory a = hook.agentOf(SNIPER);
        assertEq(a.account, address(0));
        assertFalse(a.enrolled);
    }
}
