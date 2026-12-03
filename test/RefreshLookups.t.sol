// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {Currency} from "v4-core/src/types/Currency.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {CostlyResolver, TestUniversalResolver, TestIdentityRegistry} from "./utils/LookupDoubles.sol";

/// SPEC section 3, `refresh`: anyone can call it, so neither a starved lookup nor a resolver's malformed
/// answer may decide an agent's enrolment. The lookups here go through test doubles (test/utils/
/// LookupDoubles.sol); the same paths on the real Sepolia contracts are in test/fork/EnrollLiveFork.t.sol.
contract RefreshLookupsTest is Test {
    bytes constant NAME = hex"056672657368076e616d657461670365746800"; // fresh.nametag.eth
    uint256 constant AGENT_ID = 7;
    uint256 constant LOOKUP_COST = 500_000; // far above a real resolver's ~70k, to make starving one easy

    address account = makeAddr("account");
    CostlyResolver resolver;
    NametagHook hook;
    bytes32 node;

    function setUp() public {
        resolver = new CostlyResolver(LOOKUP_COST, account);
        TestUniversalResolver ur = new TestUniversalResolver(resolver);
        TestIdentityRegistry registry = new TestIdentityRegistry(account, "fresh.nametag.eth");
        address at = address(
            uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG)
                ^ (uint160(0x5151) << 144)
        );
        deployCodeTo(
            "NametagHook.sol:NametagHook",
            abi.encode(
                IPoolManager(makeAddr("manager")), // no pool is needed to test enrolment
                Currency.wrap(address(1)),
                Currency.wrap(address(2)),
                int24(60),
                ur,
                registry,
                hex"0001",
                new address[](0),
                _params()
            ),
            at
        );
        hook = NametagHook(at);
        vm.prank(account);
        node = hook.enroll(NAME, account, AGENT_ID);
        assertEq(node, vm.ensNamehash("fresh.nametag.eth"));
    }

    /// The hook's 1/63 check sees an out-of-gas only in the call it makes itself. One call further down,
    /// both frames keep 1/64 of their gas, so the lookup fails with about 1/32 left and would count as a
    /// failed check. A minimum gas for `refresh` leaves every lookup enough to finish.
    function test_refreshCannotBeStarvedOneCallBelowTheResolver() public {
        for (uint256 gas = 100_000; gas <= 2_400_000; gas += 10_000) {
            address(hook).call{gas: gas}(abi.encodeCall(NametagHook.refresh, (node)));
            assertTrue(hook.agentOf(node).enrolled, "a starved lookup unenrolled an honest agent");
        }
    }

    function test_revertsOutOfGas_refreshBelowItsMinimumGas() public {
        (bool ok, bytes memory ret) =
            address(hook).call{gas: hook.REFRESH_MIN_GAS() - 50_000}(abi.encodeCall(NametagHook.refresh, (node)));
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(NametagHook.OutOfGas.selector));
    }

    function test_refreshWithEnoughGasKeepsAHealthyAgent() public {
        hook.refresh{gas: hook.REFRESH_MIN_GAS() + 100_000}(node);
        assertTrue(hook.agentOf(node).enrolled);
    }

    /// A resolver that answers the ENSIP-25 lookup with bytes that are not a valid string must not make
    /// `refresh` revert, which would keep a stale enrolment alive. The answer counts as no record.
    function test_refreshTreatsAMalformedTextAnswerAsNoRecord() public {
        resolver.setMalformedText(true);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    function _params() internal pure returns (NametagHook.Params memory) {
        return NametagHook.Params({
            feeAnon: 10_000,
            feeBase: 3_000,
            feeTrusted: 500,
            W: 5,
            thetaBps: 30,
            K: 3,
            M: 5,
            GOOD: 5,
            FLOOR: -6,
            REWARD: 1,
            PENALTY: 3,
            scoreMax: 7,
            C: 10,
            R: 64,
            minAmount0: 1e15
        });
    }
}
