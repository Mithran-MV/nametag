// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Test doubles for `refresh`'s lookups, never deployed. The real Sepolia contracts are tested
///         on a fork (test/fork/). These exist to show two things the real contracts are too cheap or too
///         well-behaved to show: a lookup starved of gas one call below the Universal Resolver, where the
///         hook cannot see the out-of-gas directly, and a resolver that answers with malformed data.

/// @notice Plays a name's resolver. Each answer first burns `cost` gas, like an expensive resolver. Its
///         mode makes it misbehave the ways a name owner's own resolver could.
contract CostlyResolver {
    enum Mode {
        Honest,
        MalformedText, // the ENSIP-25 answer claims far more bytes than it has
        ReturnBomb, // every answer is a huge return value sized to the gas left
        RevertBomb, // every answer is a huge revert reason sized to the gas left
        LongText // the ENSIP-25 answer is a valid string, but longer than the hook reads
    }

    uint256 public immutable cost;
    address public immutable account;
    Mode public mode;

    constructor(uint256 cost_, address account_) {
        cost = cost_;
        account = account_;
    }

    function setMode(Mode m) external {
        mode = m;
    }

    function answer(bytes calldata data) external view returns (bytes memory) {
        uint256 start = gasleft();
        while (start - gasleft() < cost) {}
        if (mode == Mode.ReturnBomb || mode == Mode.RevertBomb) {
            // Sized to the gas left: this share of it pays the memory for these bytes, so whoever copies
            // them next runs out of gas. Against the hook's old 1/63 check, both made `refresh` revert.
            uint256 share = mode == Mode.RevertBomb ? 40 : 55;
            uint256 n = _sqrt(512 * gasleft() * share / 100) * 32;
            if (mode == Mode.RevertBomb) {
                assembly {
                    revert(0, n)
                }
            }
            assembly {
                return(0, n)
            }
        }
        if (bytes4(data[:4]) == bytes4(keccak256("addr(bytes32)"))) return abi.encode(account);
        // A string whose length word claims far more bytes than follow: abi.decode would revert on it.
        if (mode == Mode.MalformedText) return abi.encode(uint256(32), type(uint256).max);
        if (mode == Mode.LongText) return abi.encode(string(new bytes(2_000)));
        return abi.encode("1");
    }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        y = x;
        uint256 z = (x + 1) / 2;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }
}

/// @notice Plays the ENS Universal Resolver: it asks the name's resolver one call down, returns its answer,
///         and, like the real one, reverts with its own error carrying the reason when that call fails.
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
