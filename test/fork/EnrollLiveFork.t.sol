// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";

import {NametagHook} from "../../src/NametagHook.sol";
import {ForkBase} from "./ForkBase.sol";

interface IPermissionedResolverWrites {
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata addressBytes) external;
}

interface IERC8004Writes {
    function setMetadata(uint256 agentId, string calldata metadataKey, bytes calldata metadataValue) external;
}

/// SPEC section 3, `enroll` and `refresh`, against the real Sepolia name the ENS setup script registered
/// (`npm run ens:setup`): name, account, agentId and fork block all come from deployments/sepolia.json.
/// Each failure is produced by breaking one real link on the fork, the way its owner could on chain.
contract EnrollLiveForkTest is ForkBase {
    event Enrolled(bytes32 indexed node, address indexed account, uint256 agentId);
    event Unenrolled(bytes32 indexed node);

    bytes name;
    bytes32 node;
    address account;
    uint256 agentId;
    address nameOwner;
    IPermissionedResolverWrites resolver;

    function setUp() public {
        string memory d = vm.readFile("deployments/sepolia.json");
        _fork(vm.parseUint(vm.parseJsonString(d, ".nametag.agents.steady.setupBlock")));
        _deployHook();
        string memory dotted = vm.parseJsonString(d, ".nametag.agents.steady.name");
        name = _dns(dotted);
        node = vm.ensNamehash(dotted);
        account = vm.parseJsonAddress(d, ".nametag.agents.steady.account");
        agentId = vm.parseUint(vm.parseJsonString(d, ".nametag.agents.steady.agentId"));
        nameOwner = vm.parseJsonAddress(d, ".nametag.parent.owner");
        resolver = IPermissionedResolverWrites(vm.parseJsonAddress(d, ".nametag.parent.resolver"));
    }

    // ---------------------------------------------------------------- the real name enrolls

    function test_enrollsTheRealSepoliaName() public {
        vm.expectEmit(address(hook));
        emit Enrolled(node, account, agentId);
        uint256 g = gasleft();
        bytes32 enrolled = hook.enroll(name, account, agentId); // permissionless: anyone may call it
        console2.log("enroll gas (first enrolment, warm fork)", g - gasleft());

        assertEq(enrolled, node);
        NametagHook.AgentInfo memory a = hook.agentOf(node);
        assertTrue(a.enrolled);
        assertEq(a.account, account);
        assertEq(a.agentId, agentId);
        assertEq(hook.nodeOf(account), node);
        (NametagHook.Tier t,) = hook.quote(node, 1e18);
        assertEq(uint8(t), uint8(NametagHook.Tier.PROBATION));
    }

    function test_enrollIsIdempotent() public {
        hook.enroll(name, account, agentId);
        hook.enroll(name, account, agentId);
        assertTrue(hook.agentOf(node).enrolled);
    }

    // ---------------------------------------------------------------- each check fails with its own error

    function test_revertsNameNotResolved_nameNowResolvesElsewhere() public {
        vm.prank(nameOwner);
        resolver.setAddress(name, 60, abi.encodePacked(makeAddr("someone else")));
        vm.expectRevert(NametagHook.NameNotResolved.selector);
        hook.enroll(name, account, agentId);
    }

    function test_revertsRegistryLinkMissing_otherAgentId() public {
        vm.expectRevert(NametagHook.RegistryLinkMissing.selector);
        hook.enroll(name, account, agentId + 1); // the name carries no ENSIP-25 record for it
    }

    function test_revertsAgentNotOwned_recordPointsAtSomeoneElsesAgent() public {
        uint256 other = agentId - 1; // an ERC-8004 entry registered by someone else
        vm.prank(nameOwner);
        resolver.setText(name, _registrationKey(other), "1");
        vm.expectRevert(NametagHook.AgentNotOwned.selector);
        hook.enroll(name, account, other);
    }

    function test_revertsBackLinkMissing_agentNamesAnotherName() public {
        vm.prank(account);
        IERC8004Writes(address(identityRegistry)).setMetadata(agentId, "ens", bytes("other.nametag.eth"));
        vm.expectRevert(NametagHook.BackLinkMissing.selector);
        hook.enroll(name, account, agentId);
    }

    // ---------------------------------------------------------------- refresh

    function test_refreshKeepsAHealthyAgent() public {
        hook.enroll(name, account, agentId);
        hook.refresh(node);
        assertTrue(hook.agentOf(node).enrolled);
    }

    function test_refreshUnenrollsOnceTheNameNoLongerResolvesToTheAccount() public {
        hook.enroll(name, account, agentId);
        vm.prank(nameOwner);
        resolver.setAddress(name, 60, abi.encodePacked(makeAddr("new owner")));
        vm.expectEmit(address(hook));
        emit Unenrolled(node);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
        assertEq(hook.nodeOf(account), bytes32(0));
    }

    function test_refreshUnenrollsOnceTheBackLinkIsRemoved() public {
        hook.enroll(name, account, agentId);
        vm.prank(account);
        IERC8004Writes(address(identityRegistry)).setMetadata(agentId, "ens", "");
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    /// Anyone can call refresh. Starving its lookups of gas must never count as a failed check: at every gas
    /// limit, refresh either completes (the agent stays enrolled) or reverts, and the guard's own
    /// `OutOfGas()` is what stops it for at least some limits.
    function test_revertsOutOfGas_refreshWithTooLittleGasNeverUnenrolls() public {
        hook.enroll(name, account, agentId);
        bool guardFired;
        for (uint256 gas = 40_000; gas <= 400_000; gas += 5_000) {
            (bool ok, bytes memory ret) = address(hook).call{gas: gas}(abi.encodeCall(NametagHook.refresh, (node)));
            assertTrue(hook.agentOf(node).enrolled, "refresh unenrolled an honest agent");
            if (!ok && keccak256(ret) == keccak256(abi.encodeWithSelector(NametagHook.OutOfGas.selector))) {
                guardFired = true;
            }
        }
        assertTrue(guardFired, "the OutOfGas guard never fired");
    }

    // ---------------------------------------------------------------- helpers

    function _registrationKey(uint256 id) internal view returns (string memory) {
        return
            string.concat(
                "agent-registration[", vm.toLowercase(vm.toString(registryInterop)), "][", vm.toString(id), "]"
            );
    }

    function _dns(string memory dotted) internal pure returns (bytes memory out) {
        bytes memory s = bytes(dotted);
        uint256 start;
        for (uint256 i; i <= s.length; ++i) {
            if (i == s.length || s[i] == ".") {
                bytes memory label = new bytes(i - start);
                for (uint256 j; j < label.length; ++j) {
                    label[j] = s[start + j];
                }
                out = abi.encodePacked(out, uint8(label.length), label);
                start = i + 1;
            }
        }
        out = abi.encodePacked(out, uint8(0));
    }
}
