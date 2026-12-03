// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";

import {NametagHook} from "../../src/NametagHook.sol";
import {ForkBase} from "./ForkBase.sol";

interface IVerifiableFactory {
    function deployProxy(address implementation, uint256 salt, bytes calldata data) external returns (address);
    function predictProxyAddress(address deployer, uint256 salt) external view returns (address);
}

interface IPermissionedResolver {
    struct Grant {
        address account;
        uint256 roleBitmap;
    }

    function initialize(Grant[] calldata grants, bytes[] calldata calls) external;
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata addressBytes) external;
    function upgradeToAndCall(address newImplementation, bytes calldata data) external payable;
    function grantRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function hasRootRoles(uint256 roleBitmap, address account) external view returns (bool);
}

interface IUserRegistry {
    function register(string calldata label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry)
        external
        returns (uint256);
    function grantRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function hasRoles(uint256 resource, uint256 roleBitmap, address account) external view returns (bool);
    function getOwner(uint256 anyId) external view returns (address);
    function getResolver(string calldata label) external view returns (address);
    function getExpiry(uint256 anyId) external view returns (uint64);
}

interface IERC8004Register {
    struct MetadataEntry {
        string metadataKey;
        bytes metadataValue;
    }

    function register(string calldata agentURI, MetadataEntry[] calldata metadata) external returns (uint256);
}

/// SPEC section 3, "claim a subname" (ADR-0006), against the real Sepolia contracts: our UserRegistry under
/// `nametag.eth`, the ENSv2 VerifiableFactory and PermissionedResolver implementation, the ERC-8004 Identity
/// Registry and the deployed NametagHook. A visitor's name gets a resolver of its own, whose roles belong to the
/// visitor; the page's wallet only registers the label and seeds the records when it creates that resolver.
contract VisitorClaimForkTest is ForkBase {
    uint256 constant ROLE_REGISTRAR = 1 << 0;
    uint256 constant ROLE_SET_TEXT = 1 << 4;
    uint256 constant ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111;
    uint256 constant ROLE_UPGRADE = 1 << 124;
    /// Every role but upgrade and its admin (ens/src/visitor.ts): nobody can change the resolver's code.
    uint256 constant VISITOR_ROLES = ALL_ROLES & ~(ROLE_UPGRADE | (ROLE_UPGRADE << 128));
    /// What the visitor holds on its subname token: set its resolver and subregistry, plus their admin roles.
    uint256 constant SUBNAME_ROLES = ((1 << 24) | (1 << 20)) | (((1 << 24) | (1 << 20)) << 128);

    IUserRegistry subregistry;
    IVerifiableFactory factory;
    address resolverImpl;
    address deployer;
    address pageWallet; // the faucet wallet, which the page's server signs with
    address keeper;
    NametagHook liveHook;
    address visitor = makeAddr("visitor");

    function setUp() public {
        _fork();
        subregistry = IUserRegistry(_addr(".nametag.parent.subregistry"));
        factory = IVerifiableFactory(_addr(".ens.verifiableFactory"));
        resolverImpl = _addr(".ens.permissionedResolverImpl");
        deployer = _addr(".nametag.parent.owner");
        pageWallet = _addr(".nametag.accounts.faucet");
        keeper = _addr(".nametag.keeper.account");
        liveHook = NametagHook(_addr(".nametag.pool.hook"));
        if (!subregistry.hasRoles(0, ROLE_REGISTRAR, pageWallet)) {
            vm.prank(deployer); // the one-time grant `npm run ens:setup` makes
            subregistry.grantRootRoles(ROLE_REGISTRAR, pageWallet);
        }
    }

    function test_aVisitorClaimsANameRegistersLinksAndEnrollsOnTheLiveHook() public {
        string memory label = "visitor-fork";
        string memory dotted = "visitor-fork.nametag.eth";
        bytes memory name = _dns(dotted);
        bytes32 node = vm.ensNamehash(dotted);
        assertEq(subregistry.getOwner(uint256(keccak256(bytes(label)))), address(0), "label is free");

        // 1. The page's wallet creates the visitor's resolver with the records seeded, then registers the label.
        address resolver = _claim(label, name);
        assertEq(subregistry.getOwner(uint256(keccak256(bytes(label)))), visitor, "the visitor owns the subname token");
        assertEq(subregistry.getResolver(label), resolver);

        // 2. The visitor registers in ERC-8004 from its own wallet, with `ens` metadata naming the subname.
        IERC8004Register.MetadataEntry[] memory meta = new IERC8004Register.MetadataEntry[](1);
        meta[0] = IERC8004Register.MetadataEntry("ens", bytes(dotted));
        vm.prank(visitor);
        uint256 agentId = IERC8004Register(address(identityRegistry)).register("data:,visitor", meta);

        // 3. The visitor writes the ENSIP-25 link on its own resolver.
        vm.prank(visitor);
        IPermissionedResolver(resolver).setText(name, _registrationKey(agentId), "1");

        // 4. The visitor enrolls on the deployed hook, from its own account.
        uint256 g = gasleft();
        vm.prank(visitor);
        assertEq(liveHook.enroll(name, visitor, agentId), node);
        console2.log("enroll gas, visitor name", g - gasleft());
        NametagHook.AgentInfo memory a = liveHook.agentOf(node);
        assertTrue(a.enrolled);
        assertEq(a.account, visitor);
        assertEq(a.agentId, agentId);
    }

    function test_thePageWalletCannotWriteAVisitorsRecordsAfterCreatingThem() public {
        bytes memory name = _dns("visitor-fork.nametag.eth");
        address resolver = _claim("visitor-fork", name);
        vm.prank(pageWallet);
        vm.expectRevert();
        IPermissionedResolver(resolver).setAddress(name, 60, abi.encodePacked(pageWallet));
        vm.prank(pageWallet);
        vm.expectRevert();
        IPermissionedResolver(resolver).setText(name, "agent-context", "{}");
    }

    function test_theKeeperCanMirrorTheScoreOnAVisitorsResolver() public {
        bytes memory name = _dns("visitor-fork.nametag.eth");
        address resolver = _claim("visitor-fork", name);
        // The keeper writes only to the resolver the page made for the name's owner (keeper/src/keeper.ts).
        assertEq(subregistry.getResolver("visitor-fork"), factory.predictProxyAddress(pageWallet, uint256(keccak256(abi.encodePacked("nametag/visitor/", "visitor-fork", subregistry.getOwner(uint256(keccak256("visitor-fork"))))))));
        vm.prank(keeper);
        uint256 g = gasleft();
        IPermissionedResolver(resolver).setText(name, "nametag.score", "1/1");
        console2.log("keeper's first score write on a visitor resolver, gas", g - gasleft());
        (bytes memory r,) = ensResolver.resolve(name, abi.encodeWithSignature("text(bytes32,string)", vm.ensNamehash("visitor-fork.nametag.eth"), "nametag.score"));
        assertEq(abi.decode(r, (string)), "1/1");
    }

    function test_aVisitorCannotUpgradeItsResolverOrGrantItselfTheRole() public {
        bytes memory name = _dns("visitor-fork.nametag.eth");
        IPermissionedResolver resolver = IPermissionedResolver(_claim("visitor-fork", name));
        assertTrue(resolver.hasRootRoles(VISITOR_ROLES, visitor), "the visitor holds every other role");
        assertFalse(resolver.hasRootRoles(ROLE_UPGRADE, visitor));
        vm.startPrank(visitor);
        vm.expectRevert();
        resolver.upgradeToAndCall(resolverImpl, "");
        vm.expectRevert();
        resolver.grantRootRoles(ROLE_UPGRADE, visitor);
        vm.stopPrank();
        assertFalse(resolver.hasRootRoles(ROLE_UPGRADE, visitor));

        // Control: on a resolver made with every role, the same upgrade goes through, so the refusal above is the role.
        address holder = makeAddr("holder");
        IPermissionedResolver.Grant[] memory grants = new IPermissionedResolver.Grant[](1);
        grants[0] = IPermissionedResolver.Grant(holder, ALL_ROLES);
        IPermissionedResolver other = IPermissionedResolver(factory.deployProxy(resolverImpl, 7, abi.encodeCall(IPermissionedResolver.initialize, (grants, new bytes[](0)))));
        vm.prank(holder);
        other.upgradeToAndCall(resolverImpl, "");
    }

    function test_thePageWalletCannotTakeAnExistingName() public {
        address resolver = _claim("visitor-fork", _dns("visitor-fork.nametag.eth"));
        uint256 steadyId = uint256(keccak256("steady"));
        address owner = subregistry.getOwner(steadyId);
        uint64 expiry = subregistry.getExpiry(steadyId);
        assertTrue(owner != address(0), "steady exists");
        vm.prank(pageWallet);
        vm.expectRevert();
        subregistry.register("steady", visitor, address(0), resolver, SUBNAME_ROLES, expiry);
        assertEq(subregistry.getOwner(steadyId), owner, "steady keeps its owner");
    }

    function test_thePageWalletHoldsNoRoleOnTheFleetsResolver() public {
        IPermissionedResolver shared = IPermissionedResolver(_addr(".nametag.parent.resolver"));
        bytes memory steady = _dns(vm.parseJsonString(deployments, ".nametag.agents.steady.name"));
        vm.prank(pageWallet);
        vm.expectRevert();
        shared.setAddress(steady, 60, abi.encodePacked(pageWallet));
    }

    // ---------------------------------------------------------------- helpers

    /// What the page's server does for a claim (server/src/claim.ts): two transactions from the page's wallet.
    function _claim(string memory label, bytes memory name) internal returns (address resolver) {
        IPermissionedResolver.Grant[] memory grants = new IPermissionedResolver.Grant[](2);
        grants[0] = IPermissionedResolver.Grant(visitor, VISITOR_ROLES);
        grants[1] = IPermissionedResolver.Grant(keeper, ROLE_SET_TEXT);
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IPermissionedResolver.setAddress, (name, 60, abi.encodePacked(visitor)));
        calls[1] = abi.encodeCall(IPermissionedResolver.setText, (name, "agent-context", '{"role":"visitor"}'));
        uint256 salt = uint256(keccak256(abi.encodePacked("nametag/visitor/", label, visitor)));
        vm.startPrank(pageWallet);
        uint256 g = gasleft();
        resolver = factory.deployProxy(resolverImpl, salt, abi.encodeCall(IPermissionedResolver.initialize, (grants, calls)));
        console2.log("resolver deploy gas", g - gasleft());
        g = gasleft();
        subregistry.register(label, visitor, address(0), resolver, SUBNAME_ROLES, subregistry.getExpiry(uint256(keccak256("steady"))));
        console2.log("subname register gas", g - gasleft());
        vm.stopPrank();
        assertEq(resolver, factory.predictProxyAddress(pageWallet, salt));
    }

    function _registrationKey(uint256 id) internal view returns (string memory) {
        return string.concat("agent-registration[", vm.toLowercase(vm.toString(registryInterop)), "][", vm.toString(id), "]");
    }

    function _dns(string memory dotted) internal pure returns (bytes memory out) {
        bytes memory s = bytes(dotted);
        uint256 start;
        for (uint256 i; i <= s.length; ++i) {
            if (i == s.length || s[i] == ".") {
                bytes memory part = new bytes(i - start);
                for (uint256 j; j < part.length; ++j) {
                    part[j] = s[start + j];
                }
                out = abi.encodePacked(out, uint8(part.length), part);
                start = i + 1;
            }
        }
        out = abi.encodePacked(out, uint8(0));
    }
}
