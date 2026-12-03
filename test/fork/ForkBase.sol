// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {Currency} from "v4-core/src/types/Currency.sol";

import {NametagHook} from "../../src/NametagHook.sol";
import {TestToken} from "../../src/TestToken.sol";
import {IUniversalResolver} from "../../src/interfaces/IUniversalResolver.sol";
import {IERC8004Identity} from "../../src/interfaces/IERC8004Identity.sol";

/// @notice Base for tests against a Sepolia fork: the real ENSv2 Universal Resolver, the real ERC-8004
///         Identity Registry and the real PoolManager, with addresses from deployments/sepolia.json.
///         The fork uses `RPC_URL` from `.env` if set, else the public endpoint in the deployments file.
///         It forks the latest block, because free public endpoints serve only about the last 128 blocks
///         of state. With an archive endpoint, set `FORK_BLOCK` to replay a fixed block.
abstract contract ForkBase is Test {
    string internal deployments;
    IPoolManager internal manager;
    IUniversalResolver internal ensResolver;
    IERC8004Identity internal identityRegistry;
    bytes internal registryInterop;
    NametagHook internal hook;

    function _fork() internal {
        deployments = vm.readFile("deployments/sepolia.json");
        string memory rpc = vm.envOr("RPC_URL", vm.parseJsonString(deployments, ".publicRpc"));
        uint256 blockNumber = vm.envOr("FORK_BLOCK", uint256(0));
        if (blockNumber == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, blockNumber);
        manager = IPoolManager(_addr(".uniswap.poolManager"));
        ensResolver = IUniversalResolver(_addr(".ens.universalResolver"));
        identityRegistry = IERC8004Identity(_addr(".erc8004.identityRegistry"));
        registryInterop = vm.parseJsonBytes(deployments, ".erc8004.identityRegistryErc7930");
    }

    function _addr(string memory path) internal view returns (address) {
        return vm.parseJsonAddress(deployments, path);
    }

    /// @dev The real hook (not the test harness), at an address carrying its permission flags.
    function _deployHook() internal {
        TestToken a = new TestToken("Nametag test USD", "ntUSD", 6, 1e9, address(this), 1e15);
        TestToken b = new TestToken("Nametag test ETH", "ntETH", 18, 1e18, address(this), 1e24);
        (Currency c0, Currency c1) = address(a) < address(b)
            ? (Currency.wrap(address(a)), Currency.wrap(address(b)))
            : (Currency.wrap(address(b)), Currency.wrap(address(a)));
        address at = address(
            uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG)
                ^ (uint160(0x4e7a) << 144)
        );
        deployCodeTo("NametagHook.sol:NametagHook", _ctorArgs(c0, c1), at);
        hook = NametagHook(at);
    }

    function _ctorArgs(Currency c0, Currency c1) private view returns (bytes memory) {
        return abi.encode(
            manager, c0, c1, int24(60), ensResolver, identityRegistry, registryInterop, new address[](0), _params()
        );
    }

    function _params() internal pure returns (NametagHook.Params memory) {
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
            minAmount0: 1e15
        });
    }
}
