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
    struct MetadataEntry {
        string metadataKey;
        bytes metadataValue;
    }

    function setMetadata(uint256 agentId, string calldata metadataKey, bytes calldata metadataValue) external;
    function register(string calldata agentURI, MetadataEntry[] calldata metadata) external returns (uint256);
    function transferFrom(address from, address to, uint256 tokenId) external;
}

/// SPEC section 3, `enroll` and `refresh`, against the real Sepolia name the ENS setup script registered
/// (`npm run ens:setup`): name, account and agentId come from deployments/sepolia.json.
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
        _fork();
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
        vm.prank(account); // only the account enrolls itself
        bytes32 enrolled = hook.enroll(name, account, agentId);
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
        _enrollAsAccount(agentId);
        _enrollAsAccount(agentId);
        assertTrue(hook.agentOf(node).enrolled);
    }

    // ---------------------------------------------------------------- each check fails with its own error

    function test_revertsNameNotResolved_nameNowResolvesElsewhere() public {
        vm.prank(nameOwner);
        resolver.setAddress(name, 60, abi.encodePacked(makeAddr("someone else")));
        vm.expectRevert(NametagHook.NameNotResolved.selector);
        _enrollAsAccount(agentId);
    }

    function test_revertsRegistryLinkMissing_otherAgentId() public {
        vm.expectRevert(NametagHook.RegistryLinkMissing.selector);
        _enrollAsAccount(agentId + 1); // the name carries no ENSIP-25 record for it
    }

    function test_revertsAgentNotOwned_recordPointsAtSomeoneElsesAgent() public {
        uint256 other = agentId - 1; // an ERC-8004 entry registered by someone else
        vm.prank(nameOwner);
        resolver.setText(name, _registrationKey(other), "1");
        vm.expectRevert(NametagHook.AgentNotOwned.selector);
        _enrollAsAccount(other);
    }

    function test_revertsBackLinkMissing_agentNamesAnotherName() public {
        vm.prank(account);
        IERC8004Writes(address(identityRegistry)).setMetadata(agentId, "ens", bytes("other.nametag.eth"));
        vm.expectRevert(NametagHook.BackLinkMissing.selector);
        _enrollAsAccount(agentId);
    }

    // ---------------------------------------------------------------- only the account enrolls itself

    function test_revertsNotTheAccount_aThirdPartyCannotEnrollTheRealAccount() public {
        vm.prank(makeAddr("third party"));
        vm.expectRevert(NametagHook.NotTheAccount.selector);
        hook.enroll(name, account, agentId);
    }

    /// Review finding (module 2): a third party registers an ERC-8004 entry naming its own name, sends
    /// it to the account, points its name at the account with the ENSIP-25 record, and enrolls the
    /// account under its name. Every link checks out, so only the caller check stops it.
    function test_revertsNotTheAccount_aThirdPartyCannotForceAnAccountUnderItsOwnName() public {
        address attacker = makeAddr("attacker");
        IERC8004Writes.MetadataEntry[] memory m = new IERC8004Writes.MetadataEntry[](1);
        m[0] = IERC8004Writes.MetadataEntry("ens", bytes("evil.nametag.eth"));
        vm.startPrank(attacker);
        uint256 y = IERC8004Writes(address(identityRegistry)).register("data:,x", m);
        IERC8004Writes(address(identityRegistry)).transferFrom(attacker, account, y);
        vm.stopPrank();
        bytes memory evil = _dns("evil.nametag.eth"); // a stand-in for a name the attacker controls
        vm.startPrank(nameOwner);
        resolver.setAddress(evil, 60, abi.encodePacked(account));
        resolver.setText(evil, _registrationKey(y), "1");
        vm.stopPrank();

        vm.prank(attacker);
        vm.expectRevert(NametagHook.NotTheAccount.selector);
        hook.enroll(evil, account, y);
        assertEq(hook.nodeOf(account), bytes32(0));
    }

    function test_theAccountMovesItselfToAnotherName() public {
        _enrollAsAccount(agentId);
        bytes memory other = _dns("other.nametag.eth");
        vm.startPrank(nameOwner);
        resolver.setAddress(other, 60, abi.encodePacked(account));
        resolver.setText(other, _registrationKey(agentId), "1");
        vm.stopPrank();
        vm.prank(account);
        IERC8004Writes(address(identityRegistry)).setMetadata(agentId, "ens", bytes("other.nametag.eth"));

        vm.prank(account);
        bytes32 moved = hook.enroll(other, account, agentId);
        assertEq(moved, vm.ensNamehash("other.nametag.eth"));
        assertEq(hook.nodeOf(account), moved);
        assertFalse(hook.agentOf(node).enrolled);
    }

    // ---------------------------------------------------------------- refresh

    function test_refreshKeepsAHealthyAgent() public {
        _enrollAsAccount(agentId);
        hook.refresh(node);
        assertTrue(hook.agentOf(node).enrolled);
    }

    function test_refreshUnenrollsOnceTheNameNoLongerResolvesToTheAccount() public {
        _enrollAsAccount(agentId);
        vm.prank(nameOwner);
        resolver.setAddress(name, 60, abi.encodePacked(makeAddr("new owner")));
        vm.expectEmit(address(hook));
        emit Unenrolled(node);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
        assertEq(hook.nodeOf(account), bytes32(0));
    }

    function test_refreshUnenrollsOnceTheAgentIdIsTransferred() public {
        _enrollAsAccount(agentId);
        vm.prank(account);
        IERC8004Writes(address(identityRegistry)).transferFrom(account, makeAddr("buyer"), agentId);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    function test_refreshUnenrollsOnceTheBackLinkIsRemoved() public {
        _enrollAsAccount(agentId);
        vm.prank(account);
        IERC8004Writes(address(identityRegistry)).setMetadata(agentId, "ens", "");
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    /// Anyone can call refresh. Starving its lookups of gas must never count as a failed check: at every gas
    /// limit, below and above `REFRESH_MIN_GAS`, refresh either completes (the agent stays enrolled) or
    /// reverts, and `OutOfGas()` is what stops it for at least some limits.
    function test_revertsOutOfGas_refreshWithTooLittleGasNeverUnenrolls() public {
        _enrollAsAccount(agentId);
        bool guardFired;
        for (uint256 gas = 40_000; gas <= hook.REFRESH_MIN_GAS() + 200_000; gas += 20_000) {
            (bool ok, bytes memory ret) = address(hook).call{gas: gas}(abi.encodeCall(NametagHook.refresh, (node)));
            assertTrue(hook.agentOf(node).enrolled, "refresh unenrolled an honest agent");
            if (!ok && keccak256(ret) == keccak256(abi.encodeWithSelector(NametagHook.OutOfGas.selector))) {
                guardFired = true;
            }
        }
        assertTrue(guardFired, "the OutOfGas guard never fired");
    }

    // ---------------------------------------------------------------- helpers

    function _enrollAsAccount(uint256 id) internal {
        vm.prank(account);
        hook.enroll(name, account, id);
    }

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
