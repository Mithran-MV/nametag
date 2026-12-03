// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {SimEngine} from "./SimEngine.sol";
import {SimConfig} from "./SimConfig.sol";

/// @notice Short runs of the LP simulation (docs/decisions/ADR-0007). They check that its books are right, not
///         what its result is: every swap's tokens are accounted for, the pools with no hook charge only their
///         fixed fee (0.30% static, 1.00% flat), every pool gets the same intents, and a seed reproduces its run
///         exactly.
contract SimulationTest is Test {
    uint32 constant BLOCKS = 400;

    function _run(uint256 seed, uint16 namespace, uint32 jumpPpb) internal returns (SimEngine e) {
        uint160 sqrtPriceX96 =
            uint160(vm.parseJsonUint(vm.readFile("deployments/sepolia.json"), ".nametag.pool.sqrtPriceX96"));
        SimEngine.Config memory c = SimConfig.base(seed, namespace, jumpPpb, sqrtPriceX96);
        c.blocks = BLOCKS;
        c.newsPpm = 20_000; // more news than the full run, so a short run blocks the informed agent
        e = new SimEngine(c);
        e.setUp();
        uint256 n = e.totalBlocks();
        for (uint256 b; b < n; ++b) {
            e.step();
        }
    }

    function _swaps(SimEngine e, uint256 p) internal view returns (uint256 n) {
        for (uint256 k; k < 4; ++k) {
            n += e.tally(p, k).trades;
        }
    }

    /// @dev What the pool took in over every swap equals the LP position's change (its amounts at the final
    ///      price plus its fees, minus its deposit), up to v4's rounding, which always favours the pool. A
    ///      swap the books missed would be off by its whole size: at least 100 ntUSD here.
    function test_everySwapIsBooked_tokensAreConserved() public {
        SimEngine e = _run(7, 1, SimConfig.NEWS_2PCT);
        for (uint256 p; p < 4; ++p) {
            (int256[2] memory swaps, int256[2] memory position) = e.conservation(p);
            uint256 tolerance = 2 * _swaps(e, p) + 2;
            for (uint256 t; t < 2; ++t) {
                assertGe(swaps[t], position[t], "the LP holds more than the swaps paid in");
                assertLe(uint256(swaps[t] - position[t]), tolerance, "a swap is missing from the books");
            }
        }
    }

    function test_poolsWithNoHookChargeOnlyTheirFixedFee() public {
        SimEngine e = _run(7, 1, SimConfig.NEWS_2PCT);
        assertGt(_swaps(e, 0), 50);
        assertGt(_swaps(e, 3), 50);
        assertEq(e.offFeeSwaps(), 0);
    }

    /// @dev Honest and anonymous intents trade in every pool. The informed agent's do too, except the ones it
    ///      skips when the news is not larger than the 1.00% it would pay: in `nametag` once blocked, and in
    ///      the flat pool always (ADR-0007 addendum).
    function test_everyPoolGetsTheSameIntents() public {
        for (uint256 s; s < 2; ++s) {
            uint32 jump = s == 0 ? SimConfig.NEWS_2PCT : SimConfig.NEWS_1PCT;
            SimEngine e = _run(11, uint16(1 + s), jump);
            for (uint256 k; k < 3; ++k) {
                uint32 base = e.tally(0, k).trades;
                assertGt(base, 0);
                assertEq(e.tally(2, k).trades, base, "nametag-rotate");
                uint32 skipped = k == 1 ? e.gradesOf(1).informedSkipped : 0;
                assertEq(e.tally(1, k).trades + skipped, base, "nametag");
                uint32 flatSkipped = k == 1 ? e.gradesOf(3).informedSkipped : 0;
                assertEq(e.tally(3, k).trades + flatSkipped, base, "flat-1pct");
            }
            if (s == 0) {
                assertEq(e.gradesOf(1).informedSkipped, 0, "2% news pays the 1.00% fee");
                assertEq(e.gradesOf(3).informedSkipped, 0, "2% news pays the flat 1.00% fee");
            } else {
                assertEq(e.tally(3, 1).trades, 0, "1% news never beats the flat 1.00% fee");
            }
        }
    }

    function test_aSeedReproducesItsRun() public {
        string memory a = _run(3, 1, SimConfig.NEWS_2PCT).json();
        string memory b = _run(3, 2, SimConfig.NEWS_2PCT).json();
        string memory c = _run(4, 3, SimConfig.NEWS_2PCT).json();
        assertEq(keccak256(bytes(a)), keccak256(bytes(b)));
        assertTrue(keccak256(bytes(a)) != keccak256(bytes(c)));
    }

    /// @dev The informed agent trades ahead of news, so the static pool's LP loses to it; in the Nametag pool
    ///      its trades grade toxic and it is blocked (SPEC section 4).
    function test_informedFlowCostsTheStaticLp_andIsBlockedByTheHook() public {
        SimEngine e = _run(7, 1, SimConfig.NEWS_2PCT);
        assertLt(e.tally(0, 1).net, 0);
        SimEngine.Grades memory g = e.gradesOf(1);
        assertGe(g.informedBlocked, 1);
        assertGe(g.informedToxic, 2);
    }
}
