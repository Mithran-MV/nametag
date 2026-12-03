// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";

/// SPEC section 4 "Tiers": PROBATION until M grades, then VERIFIED, and TRUSTED with a good score
/// inside an allowance that counts pending trades. Starting parameters: M = 5, GOOD = 5, C = 10.
contract TiersTest is NametagFixture {
    using StateLibrary for IPoolManager;

    bytes32 constant SWAP_PRICED = keccak256("SwapPriced(bytes32,uint8,uint24,uint128)");
    uint256 constant W = 5;

    function setUp() public override {
        super.setUp();
        hook.enrollForTest(STEADY, steady, STEADY_ID);
    }

    function test_probationUntilMGrades() public {
        _benignSells(4);
        assertEq(uint8(_tierOfSwap(steady, true, -int256(ONE / 10))), uint8(NametagHook.Tier.PROBATION));
    }

    function test_trustedAfterMBenignGradesWithinAllowance() public {
        _makeTrusted(); // score 5, graded 5, allowance 5 x 1e17 = 5e17
        assertEq(uint8(_tierOfSwap(steady, true, -int256(ONE / 10))), uint8(NametagHook.Tier.TRUSTED));
    }

    function test_trustedPaysTheTrustedFeeToLps() public {
        _makeTrusted();
        // Worked example: 1e17 token0 in at 0.05% = 5e13 base units to the LPs.
        (uint256 before0,) = manager.getFeeGrowthGlobals(poolId);
        uint128 liquidity = manager.getLiquidity(poolId);
        assertEq(_swapFee(steady, true, -int256(ONE / 10), _id(STEADY)), FEE_TRUSTED);
        (uint256 after0,) = manager.getFeeGrowthGlobals(poolId);
        assertApproxEqAbs((after0 - before0) * liquidity >> 128, 5e13, 1);
    }

    function test_overTheAllowanceIsVerified() public {
        _makeTrusted();
        assertEq(uint8(_tierOfSwap(steady, true, -int256(6 * ONE / 10))), uint8(NametagHook.Tier.VERIFIED));
    }

    function test_pendingTradesUseUpTheAllowance() public {
        _makeTrusted();
        assertEq(uint8(_tierOfSwap(steady, true, -int256(3 * ONE / 10))), uint8(NametagHook.Tier.TRUSTED));
        // Not graded yet: 3e17 pending + 3e17 > 5e17.
        assertEq(uint8(_tierOfSwap(steady, true, -int256(3 * ONE / 10))), uint8(NametagHook.Tier.VERIFIED));
        // That VERIFIED trade is queued too: 6e17 pending leaves no room at all.
        assertEq(hook.agentOf(STEADY).pending0, 6 * ONE / 10);
        assertEq(uint8(_tierOfSwap(steady, true, -int256(ONE / 1000))), uint8(NametagHook.Tier.VERIFIED));
        // Once graded, the pending volume is released and the earned allowance grows.
        _closeWindow();
        hook.grade(20);
        assertEq(uint8(_tierOfSwap(steady, true, -int256(3 * ONE / 10))), uint8(NametagHook.Tier.TRUSTED));
    }

    function test_belowGoodAfterMGradesIsVerified() public {
        _benignSells(6); // score 6
        _toxicSell(); // score 3, graded 7
        assertEq(hook.agentOf(STEADY).score, 3);
        assertEq(uint8(_tierOfSwap(steady, true, -int256(ONE / 100))), uint8(NametagHook.Tier.VERIFIED));
        assertEq(_swapFee(steady, true, -int256(ONE / 100), _id(STEADY)), FEE_BASE);
    }

    function test_oneToxicGradeFromTheTopLeavesTrusted() public {
        _benignSells(9); // clamped at scoreMax = 7
        assertEq(hook.agentOf(STEADY).score, 7);
        _toxicSell(); // 7 - 3 = 4 < GOOD
        assertEq(uint8(_tierOfSwap(steady, true, -int256(ONE / 100))), uint8(NametagHook.Tier.VERIFIED));
    }

    /// Re-review finding: trades below the minimum are never graded, so at an identity fee a toxic agent
    /// could split its flow into them and never be penalised. They pay ANON, even for a trusted agent.
    function test_tradesBelowTheMinimumPayAnonEvenWhenTrusted() public {
        _makeTrusted();
        assertEq(uint8(_tierOfSwap(steady, true, -1e14)), uint8(NametagHook.Tier.ANON));
        (NametagHook.Tier t, uint24 fee) = hook.quote(STEADY, 1e14);
        assertEq(uint8(t), uint8(NametagHook.Tier.ANON));
        assertEq(fee, FEE_ANON);
        assertEq(uint8(_tierOfSwap(steady, true, -int256(uint256(MIN_AMOUNT0)))), uint8(NametagHook.Tier.TRUSTED));
    }

    // ---------------------------------------------------------------- the amount0 estimate

    function test_token1SpecifiedSwapsAreConvertedAtTheBlockOpenPrice() public {
        _makeTrusted(); // allowance 5e17 token0, price about 1
        // Exact output of 1e17 token1 (zeroForOne): about 1e17 token0, inside the allowance.
        assertEq(uint8(_tierOfSwap(steady, true, int256(ONE / 10))), uint8(NametagHook.Tier.TRUSTED));
        // Exact output of 1e17 token0 (oneForZero): exact; about 2e17 pending + 1e17, inside.
        assertEq(uint8(_tierOfSwap(steady, false, int256(ONE / 10))), uint8(NametagHook.Tier.TRUSTED));
        // Exact input of 3e17 token1 (oneForZero): about 3e17 token0; 2e17 pending + 3e17 > 5e17, over it.
        assertEq(uint8(_tierOfSwap(steady, false, -int256(3 * ONE / 10))), uint8(NametagHook.Tier.VERIFIED));
    }

    function testFuzz_swapTierMatchesQuote(uint256 amount) public {
        _makeTrusted();
        amount = bound(amount, 1e6, 1e18);
        (NametagHook.Tier quoted, uint24 quotedFee) = hook.quote(STEADY, amount);
        vm.recordLogs();
        _swap(steady, true, -int256(amount), _id(STEADY));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(uint8(_tierFromLogs(logs)), uint8(quoted));
        assertEq(_feeFromLogs(logs), quotedFee);
    }

    function test_quoteForUnknownAndProbation() public view {
        (NametagHook.Tier t, uint24 fee) = hook.quote(SNIPER, ONE);
        assertEq(uint8(t), uint8(NametagHook.Tier.ANON));
        assertEq(fee, FEE_ANON);
        (t, fee) = hook.quote(STEADY, ONE);
        assertEq(uint8(t), uint8(NametagHook.Tier.PROBATION));
        assertEq(fee, FEE_BASE);
    }

    // ---------------------------------------------------------------- helpers

    function _makeTrusted() internal {
        _benignSells(5);
        NametagHook.AgentInfo memory a = hook.agentOf(STEADY);
        assertEq(a.score, 5);
        assertEq(a.graded, 5);
        assertEq(a.allowance0, 5 * ONE / 10);
    }

    /// `n` sells of exactly 1 token0 each, graded benign: each earns 1e18 / C = 1e17 allowance.
    function _benignSells(uint256 n) internal {
        for (uint256 i; i < n; ++i) {
            _swap(steady, true, -int256(ONE), _id(STEADY));
        }
        _closeWindow();
        hook.grade(20);
    }

    function _toxicSell() internal {
        _swap(steady, true, -int256(ONE / 100), _id(STEADY));
        _nextBlock();
        _swap(mover, true, -int256(200 * ONE), "");
        _closeWindow();
        hook.grade(20);
        // Restore the price so later trades start near 1.
        _nextBlock();
        _swap(mover, false, -int256(204 * ONE), "");
        _closeWindow();
        hook.grade(20);
    }

    function _closeWindow() internal {
        for (uint256 i; i <= W; ++i) {
            _nextBlock();
            hook.checkpoint();
        }
    }

    function _tierOfSwap(address who, bool zeroForOne, int256 amountSpecified) internal returns (NametagHook.Tier) {
        vm.recordLogs();
        _swap(who, zeroForOne, amountSpecified, _id(STEADY));
        return _tierFromLogs(vm.getRecordedLogs());
    }

    function _tierFromLogs(Vm.Log[] memory logs) internal view returns (NametagHook.Tier) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(hook) && logs[i].topics[0] == SWAP_PRICED) {
                (uint8 tier,,) = abi.decode(logs[i].data, (uint8, uint24, uint128));
                return NametagHook.Tier(tier);
            }
        }
        revert("no SwapPriced event");
    }
}
