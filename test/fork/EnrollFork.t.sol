// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {NametagHook} from "../../src/NametagHook.sol";
import {ForkBase} from "./ForkBase.sol";

/// SPEC section 3, `enroll` checks 2 to 5, against the real ENSv2 and ERC-8004 contracts on a Sepolia fork.
contract EnrollForkTest is ForkBase {
    // yo-unwrapped.eth: an ENSv2 name with an on-chain resolver, found in ETHRegistrar logs (docs/FACTS.md).
    bytes constant EXISTING = hex"0c796f2d756e777261707065640365746800";

    function setUp() public {
        _fork();
        _deployHook();
    }

    function test_revertsNameNotResolved_unregisteredName() public {
        vm.expectRevert(NametagHook.NameNotResolved.selector);
        hook.enroll(hex"146e6f2d737563682d6e616d652d6e616d657461670365746800", address(this), 1); // no-such-name-nametag.eth
    }

    function test_revertsNameNotResolved_nameResolvesToAnotherAccount() public {
        vm.expectRevert(NametagHook.NameNotResolved.selector);
        hook.enroll(EXISTING, address(this), 1);
    }

    function test_revertsRegistryLinkMissing_nameWithoutTheEnsip25Record() public {
        address owner = _resolveAddr(EXISTING);
        assertTrue(owner != address(0));
        vm.prank(owner); // only the account enrolls itself
        vm.expectRevert(NametagHook.RegistryLinkMissing.selector);
        hook.enroll(EXISTING, owner, 1);
    }

    function _resolveAddr(bytes memory dnsName) internal view returns (address) {
        (bytes memory r,) =
            ensResolver.resolve(dnsName, abi.encodeWithSignature("addr(bytes32)", vm.ensNamehash("yo-unwrapped.eth")));
        return abi.decode(r, (address));
    }
}
