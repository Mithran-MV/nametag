// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {NametagHook} from "../../src/NametagHook.sol";
import {SimEngine} from "./SimEngine.sol";

/// @notice The simulation's settings, fixed in docs/decisions/ADR-0007 before its first run. One place, used by
///         script/Simulate.s.sol and test/sim/Simulation.t.sol.
library SimConfig {
    /// @dev News of ±2% (the demo's `mover` size) and the second setting, ±1%. Parts per billion.
    uint32 internal constant NEWS_2PCT = 20_000_000;
    uint32 internal constant NEWS_1PCT = 10_000_000;

    function base(uint256 seed, uint16 namespace, uint32 jumpPpb, uint160 sqrtPriceX96)
        internal
        pure
        returns (SimEngine.Config memory)
    {
        return SimEngine.Config({
            seed: seed,
            namespace: namespace,
            blocks: 3_000, // 10 hours of 12-second blocks
            tail: 7, // W + 2: the last trades' windows close and are graded
            horizon: 10, // markout 10 blocks (2 minutes) after each swap
            diffusionPpb: 700_000, // uniform within ±0.07% a block: sd about 0.04%, about 60% a year
            newsPpm: 10_000, // news in 1% of blocks
            jumpPpb: jumpPpb,
            honest: 3,
            honestPpm: 50_000, // each honest agent trades in 5% of blocks
            anonPpm: 50_000, // the anonymous trader too
            sizeMin: 100e6, // ntUSD base units, 6 decimals
            sizeMax: 1_000e6, // ntUSD base units, 6 decimals
            informedSize: 1_000e6, // ntUSD base units, 6 decimals
            seriesEvery: 30,
            sqrtPriceX96: sqrtPriceX96,
            params: liveParams()
        });
    }

    /// @dev The deployed hook's parameters (script/Deploy.s.sol `_params`, with ntUSD as token0).
    ///      scripts/check-proof.mjs compares them with the live hook's `params()`.
    function liveParams() internal pure returns (NametagHook.Params memory) {
        return NametagHook.Params({
            feeAnon: 10_000,
            feeBase: 3_000,
            feeTrusted: 500,
            W: 5,
            thetaBps: 30,
            K: 3,
            M: 5,
            GOOD: 5,
            FLOOR: -6,
            REWARD: 1,
            PENALTY: 3,
            scoreMax: 7,
            C: 10,
            R: 64,
            minAmount0: 1e6 // 1 ntUSD, 6 decimals
        });
    }
}
