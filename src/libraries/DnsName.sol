// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice DNS-encoded ENS names: length-prefixed labels ending in a zero byte, for example
///         `0x076e616d65746167 0365746800` for "nametag.eth". This is the form the ENS Universal
///         Resolver takes. Callers check `isValid` first; `namehash` and `toDotted` assume a valid name.
library DnsName {
    /// @notice True if `name` is one or more labels of 1 to 255 bytes, each without a dot, followed by
    ///         exactly one terminating zero byte and nothing else.
    function isValid(bytes memory name) internal pure returns (bool) {
        uint256 i;
        uint256 labels;
        while (i < name.length) {
            uint256 len = uint8(name[i]);
            if (len == 0) return labels != 0 && i == name.length - 1;
            if (i + 1 + len >= name.length) return false; // the label must leave room for the terminator
            for (uint256 j = i + 1; j <= i + len; ++j) {
                if (name[j] == ".") return false;
            }
            i += 1 + len;
            ++labels;
        }
        return false;
    }

    /// @notice The ENS namehash of a valid DNS-encoded name.
    function namehash(bytes memory name) internal pure returns (bytes32 node) {
        return _namehashFrom(name, 0);
    }

    /// @notice The dotted form of a valid DNS-encoded name, for example "steady.nametag.eth".
    function toDotted(bytes memory name) internal pure returns (string memory) {
        bytes memory out = new bytes(name.length - 2);
        uint256 i;
        uint256 o;
        while (true) {
            uint256 len = uint8(name[i]);
            for (uint256 j; j < len; ++j) {
                out[o++] = name[i + 1 + j];
            }
            i += 1 + len;
            if (uint8(name[i]) == 0) break;
            out[o++] = ".";
        }
        return string(out);
    }

    /// @dev namehash(label.rest) = keccak256(namehash(rest), keccak256(label)); the root is 0.
    function _namehashFrom(bytes memory name, uint256 i) private pure returns (bytes32) {
        uint256 len = uint8(name[i]);
        if (len == 0) return bytes32(0);
        bytes32 labelHash;
        assembly ("memory-safe") {
            labelHash := keccak256(add(add(name, 33), i), len)
        }
        return keccak256(abi.encodePacked(_namehashFrom(name, i + 1 + len), labelHash));
    }
}
