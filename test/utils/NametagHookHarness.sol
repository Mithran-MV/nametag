// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {NametagHook} from "../../src/NametagHook.sol";
import {IUniversalResolver} from "../../src/interfaces/IUniversalResolver.sol";
import {IERC8004Identity} from "../../src/interfaces/IERC8004Identity.sol";

/// @notice Test-only. Exposes the hook's enrollment bookkeeping without the ENS and ERC-8004 checks, so
///         local tests of pricing and grading need no network. The real `enroll` and its checks are
///         tested against a Sepolia fork (test/fork/). Never deployed outside tests.
contract NametagHookHarness is NametagHook {
    constructor(
        IPoolManager manager,
        Currency currency0,
        Currency currency1,
        int24 tickSpacing,
        IUniversalResolver ensResolver,
        IERC8004Identity identityRegistry,
        bytes memory registryInterop,
        address[] memory routers,
        Params memory p
    )
        NametagHook(
            manager, currency0, currency1, tickSpacing, ensResolver, identityRegistry, registryInterop, routers, p
        )
    {}

    function enrollForTest(bytes32 node, address account, uint256 agentId) external {
        _enroll(node, account, agentId, abi.encodePacked(node));
    }

    function unenrollForTest(bytes32 node) external {
        _unenroll(node);
    }
}
