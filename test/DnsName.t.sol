// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {DnsName} from "../src/libraries/DnsName.sol";

/// `enroll` takes a DNS-encoded name (length-prefixed labels, ending in a zero byte), as the Universal
/// Resolver does. The hook derives the node and the dotted name from it. Expected values come from
/// forge's own `vm.ensNamehash`, which hashes the dotted string independently.
contract DnsNameTest is Test {
    function test_namehashMatchesEns() public pure {
        assertEq(DnsName.namehash(hex"0365746800"), vm.ensNamehash("eth"));
        assertEq(DnsName.namehash(hex"076e616d657461670365746800"), vm.ensNamehash("nametag.eth"));
        assertEq(DnsName.namehash(_dns3("steady", "nametag", "eth")), vm.ensNamehash("steady.nametag.eth"));
    }

    function test_toDotted() public pure {
        assertEq(DnsName.toDotted(hex"0365746800"), "eth");
        assertEq(DnsName.toDotted(_dns3("steady", "nametag", "eth")), "steady.nametag.eth");
    }

    function test_malformedNamesAreInvalid() public pure {
        assertFalse(DnsName.isValid(""));
        assertFalse(DnsName.isValid(hex"00")); // the root: no labels
        assertFalse(DnsName.isValid(hex"03657468")); // no terminating zero
        assertFalse(DnsName.isValid(hex"0465746800")); // label longer than the bytes left
        assertFalse(DnsName.isValid(hex"036574680000")); // bytes after the terminator
        assertFalse(DnsName.isValid(hex"03612e620365746800")); // a dot inside a label ("a.b")
        assertTrue(DnsName.isValid(hex"0365746800"));
    }

    function testFuzz_namehashMatchesEns(uint8 a, uint8 b, uint256 seed) public pure {
        string memory l1 = _label(bound(a, 1, 20), seed);
        string memory l2 = _label(bound(b, 1, 20), seed >> 128);
        bytes memory dns = _dns3(l1, l2, "eth");
        string memory dotted = string.concat(l1, ".", l2, ".eth");
        assertTrue(DnsName.isValid(dns));
        assertEq(DnsName.namehash(dns), vm.ensNamehash(dotted));
        assertEq(DnsName.toDotted(dns), dotted);
    }

    function _dns3(string memory a, string memory b, string memory c) internal pure returns (bytes memory) {
        return
            abi.encodePacked(uint8(bytes(a).length), a, uint8(bytes(b).length), b, uint8(bytes(c).length), c, uint8(0));
    }

    function _label(uint256 len, uint256 seed) internal pure returns (string memory) {
        bytes memory out = new bytes(len);
        for (uint256 i; i < len; ++i) {
            out[i] = bytes1(uint8(97 + uint8(uint256(keccak256(abi.encode(seed, i))) % 26)));
        }
        return string(out);
    }
}
