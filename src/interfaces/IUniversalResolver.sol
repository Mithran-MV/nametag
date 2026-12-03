// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice The ENS Universal Resolver read the hook uses (ENSv2 on Sepolia; address in the deployments file).
///         `name` is DNS-encoded; `data` is a resolver call such as `addr(bytes32)` or `text(bytes32,string)`.
///         `result` is that call's raw return data. Names that need CCIP-Read revert, so they cannot enroll.
interface IUniversalResolver {
    function resolve(bytes calldata name, bytes calldata data)
        external
        view
        returns (bytes memory result, address resolver);
}
