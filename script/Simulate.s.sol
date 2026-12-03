// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";

import {SimEngine} from "../test/sim/SimEngine.sol";
import {SimConfig} from "../test/sim/SimConfig.sol";

/// @notice The LP simulation's full run (docs/decisions/ADR-0007), local only: no RPC, no keys, nothing sent.
///         Two news settings, 20 seeds each, every run through the static 0.30% pool and both Nametag pools.
///         Writes one JSON line per run to sim/results.jsonl; `node scripts/sim-report.mjs` turns that into
///         the chart and the PROOF.md numbers. `npm run sim` runs both.
contract Simulate is Script {
    string constant OUT = "sim/results.jsonl";
    uint256 constant SEEDS = 20;

    function run() external {
        uint160 sqrtPriceX96 =
            uint160(vm.parseJsonUint(vm.readFile("deployments/sepolia.json"), ".nametag.pool.sqrtPriceX96"));
        string[2] memory names = ["news-2pct", "news-1pct"];
        uint32[2] memory jumps = [SimConfig.NEWS_2PCT, SimConfig.NEWS_1PCT];
        vm.writeFile(OUT, "");
        for (uint256 s; s < 2; ++s) {
            for (uint256 seed = 1; seed <= SEEDS; ++seed) {
                SimEngine e = new SimEngine(SimConfig.base(seed, uint16(s * 100 + seed), jumps[s], sqrtPriceX96));
                e.setUp();
                uint256 n = e.totalBlocks();
                for (uint256 b; b < n; ++b) {
                    e.step();
                }
                vm.writeLine(OUT, string.concat('{"setting":"', names[s], '","run":', e.json(), "}"));
                console2.log(names[s], "seed", seed);
            }
        }
    }
}
