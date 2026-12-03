// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Test doubles for `refresh`'s lookups, never deployed. The real Sepolia contracts are tested
///         on a fork (test/fork/). These exist to show two things the real contracts are too cheap or too
///         well-behaved to show: a lookup starved of gas one call below the Universal Resolver, where the
///         hook cannot see the out-of-gas directly, and a resolver that answers with malformed data.

/// @notice Plays a name's resolver. Each answer first burns `cost` gas, like an expensive resolver.
contract CostlyResolver {
    uint256 public immutable cost;
    address public immutable account;
    bool public malformedText;

    constructor(uint256 cost_, address account_) {
        cost = cost_;
        account = account_;
    }

    function setMalformedText(bool on) external {
        malformedText = on;
    }

    function answer(bytes calldata data) external view returns (bytes memory) {
        uint256 start = gasleft();
        while (start - gasleft() < cost) {}
        if (bytes4(data[:4]) == bytes4(keccak256("addr(bytes32)"))) return abi.encode(account);
        // A string whose length word claims far more bytes than follow: abi.decode would revert on it.
        if (malformedText) return abi.encode(uint256(32), type(uint256).max);
        return abi.encode("1");
    }
}

/// @notice Plays the ENS Universal Resolver: it asks the name's resolver one call down and, like the
///         real one, reverts with its own error when that call fails.
contract TestUniversalResolver {
    error ResolverError(bytes reason);

    CostlyResolver public immutable inner;

    constructor(CostlyResolver inner_) {
        inner = inner_;
    }

    function resolve(bytes calldata, bytes calldata data) external view returns (bytes memory, address) {
        try inner.answer(data) returns (bytes memory r) {
            return (r, address(inner));
        } catch (bytes memory reason) {
            revert ResolverError(reason);
        }
    }
}

/// @notice Plays the ERC-8004 Identity Registry for one agent.
contract TestIdentityRegistry {
    address public immutable account;
    string internal ensName;

    constructor(address account_, string memory ensName_) {
        account = account_;
        ensName = ensName_;
    }

    function ownerOf(uint256) external view returns (address) {
        return account;
    }

    function getMetadata(uint256, string calldata) external view returns (bytes memory) {
        return bytes(ensName);
    }
}
