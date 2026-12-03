// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Test.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";

import {NametagHook, NametagErrors} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// SPEC section 2 (the refusal path) and section 1 step 5. Starting parameters: FLOOR = -6, PENALTY = 3,
/// so two toxic grades from a fresh record (score 0) block an agent.
contract BlockingTest is NametagFixture {
    event AgentBlocked(bytes32 indexed node);
    event Graded(bytes32 indexed node, bool toxic, int32 score, uint32 graded, uint128 allowance);

    bytes32 constant AGENT_BLOCKED = keccak256("AgentBlocked(bytes32)");
    bytes32 constant SWAP_PRICED = keccak256("SwapPriced(bytes32,uint8,uint24,uint128)");
    bytes32 constant FRESH = keccak256("fresh.nametag.eth");
    address fresh = makeAddr("fresh");
    uint256 constant FRESH_ID = 99;
    uint256 constant W = 5;

    function setUp() public override {
        super.setUp();
        hook.enrollForTest(STEADY, steady, STEADY_ID);
    }

    // ---------------------------------------------------------------- becoming blocked

    function test_scoreAtFloorBlocksNodeAccountAndAgentIdForever() public {
        _queueToxicSells(2);
        _nextBlock();
        vm.expectEmit(address(hook));
        emit AgentBlocked(STEADY);
        hook.checkpoint(); // the closing price: grades both

        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.score, -6);
        assertTrue(a.blocked);
        assertTrue(hook.blockedNode(STEADY));
        assertTrue(hook.blockedAccount(steady));
        assertTrue(hook.blockedAgentId(STEADY_ID));
    }

    // ---------------------------------------------------------------- must revert: AgentBlocked

    function test_revertsAgentBlocked_blockedAgentSwapsWithItsIdentity() public {
        _block();
        vm.expectRevert(
            _hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagErrors.AgentBlocked.selector, STEADY))
        );
        _swap(steady, true, -int256(ONE), _id(STEADY));
    }

    function test_revertsAgentBlocked_throughTheAllowlistedRouterToo() public {
        _block();
        vm.prank(steady, steady);
        vm.expectRevert(
            _hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagErrors.AgentBlocked.selector, STEADY))
        );
        msRouter.swap(key, _params(true, -int256(ONE)), _id(STEADY));
    }

    function test_quoteSaysBlocked() public {
        _block();
        (NametagHook.Tier t, uint24 fee) = hook.quote(STEADY, ONE);
        assertEq(uint8(t), uint8(NametagHook.Tier.BLOCKED));
        assertEq(fee, 0);
    }

    /// Review finding: once module 2's `refresh` unenrolls a blocked agent (its ENS name stops resolving),
    /// the agent was priced ANON instead of refused. The refusal does not depend on enrolment.
    function test_revertsAgentBlocked_afterItsNodeIsUnenrolled() public {
        _block();
        hook.unenrollForTest(STEADY);
        vm.expectRevert(
            _hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagErrors.AgentBlocked.selector, STEADY))
        );
        _swap(steady, true, -int256(ONE), _id(STEADY));

        (NametagHook.Tier t, uint24 fee) = hook.quote(STEADY, ONE);
        assertEq(uint8(t), uint8(NametagHook.Tier.BLOCKED));
        assertEq(fee, 0);
        // Someone else copying the node still trades ANON.
        assertEq(_swapFee(stranger, true, -int256(ONE), _id(STEADY)), FEE_ANON);
    }

    // ---------------------------------------------------------------- the swap that blocks its own agent

    function test_swapThatBlocksItsOwnAgentIsPricedAnonAndTheBlockPersists() public {
        _queueToxicSells(2); // graded by nobody yet
        assertEq(hook.pendingCount(), 2);

        // The agent's own next swap, in the next block, records the closing price and grades both
        // trades (K = 3), which blocks it. That swap is priced ANON instead of reverting, so the block
        // is not undone, and it is not queued.
        _nextBlock();
        vm.recordLogs();
        _swap(steady, true, -int256(ONE), _id(STEADY));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(_feeFromLogs(logs), FEE_ANON);
        assertTrue(_hasLog(logs, AGENT_BLOCKED));
        (bytes32 pricedNode, uint8 pricedTier) = _swapPriced(logs);
        assertEq(pricedNode, bytes32(0));
        assertEq(pricedTier, uint8(NametagHook.Tier.ANON));
        assertTrue(hook.blockedNode(STEADY));
        assertEq(hook.pendingCount(), 0);
        assertEq(hook.agentOf(STEADY).pending0, 0);

        // The next swap with the identity is refused.
        vm.expectRevert(
            _hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagErrors.AgentBlocked.selector, STEADY))
        );
        _swap(steady, true, -int256(ONE), _id(STEADY));
    }

    /// Review finding: dust trades graded benign (+REWARD each) offset every toxic grade, so the agent was
    /// never blocked. Trades below the minimum are not graded, so two toxic grades still block it.
    function test_dustCannotOffsetToxicGrades() public {
        _queueToxicSells(1);
        _closeAndGrade();
        assertEq(hook.agentOf(STEADY).score, -3);
        for (uint256 i; i < 3; ++i) {
            _swap(steady, false, -10, _id(STEADY));
            _swap(steady, false, -1e14, _id(STEADY));
        }
        _queueToxicSells(1);
        _closeAndGrade();
        assertTrue(hook.blockedNode(STEADY));
    }

    // ---------------------------------------------------------------- what a block does not stop

    function test_blockedAgentCanStillTradeAnonymouslyAtTheAnonFee() public {
        _block();
        assertEq(_swapFee(steady, true, -int256(ONE), ""), FEE_ANON);
    }

    function test_blockedNodeCopiedByAnotherAccountIsAnonNotRefused() public {
        _block();
        assertEq(_swapFee(stranger, true, -int256(ONE), _id(STEADY)), FEE_ANON);
    }

    // ---------------------------------------------------------------- must revert: PreviouslyBlocked

    function test_revertsPreviouslyBlocked_sameNode() public {
        _block();
        vm.expectRevert(NametagHook.PreviouslyBlocked.selector);
        hook.enrollForTest(STEADY, fresh, FRESH_ID);
    }

    function test_revertsPreviouslyBlocked_sameAccount() public {
        _block();
        vm.expectRevert(NametagHook.PreviouslyBlocked.selector);
        hook.enrollForTest(FRESH, steady, FRESH_ID);
    }

    function test_revertsPreviouslyBlocked_sameAgentId() public {
        _block();
        vm.expectRevert(NametagHook.PreviouslyBlocked.selector);
        hook.enrollForTest(FRESH, fresh, STEADY_ID);
    }

    function test_revertsPreviouslyBlocked_afterUnenroll() public {
        _block();
        hook.unenrollForTest(STEADY);
        assertTrue(hook.blockedNode(STEADY));
        vm.expectRevert(NametagHook.PreviouslyBlocked.selector);
        hook.enrollForTest(STEADY, steady, STEADY_ID);
    }

    // ---------------------------------------------------------------- after the block

    function test_leftoverTradesOfABlockedAgentDoNotMoveItsRecord() public {
        _queueToxicSells(3);
        _closeAndGrade(); // two toxic grades block it; the third entry is dropped
        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.score, -6);
        assertEq(a.graded, 2);
        assertEq(a.pending0, 0);
        assertEq(hook.pendingCount(), 0);
    }

    function test_accountBlockedThroughAnOldNodeIsRefusedUnderItsNewNode() public {
        _queueToxicSells(2); // queued as STEADY
        hook.enrollForTest(SNIPER, steady, SNIPER_ID); // steady moves to a new node before grading
        _closeAndGrade(); // STEADY's record is blocked, and with it the account
        assertTrue(hook.blockedAccount(steady));
        vm.expectRevert(
            _hookRevert(IHooks.beforeSwap.selector, abi.encodeWithSelector(NametagErrors.AgentBlocked.selector, SNIPER))
        );
        _swap(steady, true, -int256(ONE), _id(SNIPER));
    }

    // ---------------------------------------------------------------- helpers

    /// `n` small toxic sells by steady in block b, a 4% drop in block b+1, and block-open prices up to
    /// block b+W. Their windows close at the next block's first price. Nothing is graded yet.
    function _queueToxicSells(uint256 n) internal {
        for (uint256 i; i < n; ++i) {
            _swap(steady, true, -int256(ONE / 100), _id(STEADY));
        }
        _nextBlock();
        hook.checkpoint();
        _swap(mover, true, -int256(200 * ONE), ""); // grades nothing: the windows are still open
        for (uint256 i; i < W - 1; ++i) {
            _nextBlock();
            hook.checkpoint();
        }
        assertEq(hook.pendingCount(), n);
    }

    function _closeAndGrade() internal {
        _nextBlock();
        hook.checkpoint();
        hook.grade(100);
    }

    function _block() internal {
        _queueToxicSells(2);
        _closeAndGrade();
        assertTrue(hook.blockedNode(STEADY));
    }

    function _hasLog(Vm.Log[] memory logs, bytes32 topic) internal view returns (bool) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(hook) && logs[i].topics[0] == topic) return true;
        }
        return false;
    }

    function _swapPriced(Vm.Log[] memory logs) internal view returns (bytes32 node, uint8 tier) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(hook) && logs[i].topics[0] == SWAP_PRICED) {
                (tier,,) = abi.decode(logs[i].data, (uint8, uint24, uint128));
                return (logs[i].topics[1], tier);
            }
        }
        revert("no SwapPriced event");
    }
}
