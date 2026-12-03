// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice The two ERC-8004 Identity Registry reads `enroll` makes (address in the deployments file).
interface IERC8004Identity {
    function ownerOf(uint256 agentId) external view returns (address);
    function getMetadata(uint256 agentId, string calldata metadataKey) external view returns (bytes memory);
}
