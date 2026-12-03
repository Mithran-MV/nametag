// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {Currency} from "v4-core/src/types/Currency.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {CostlyResolver, ForwardingProxy, TestUniversalResolver, TestIdentityRegistry} from "./utils/LookupDoubles.sol";

/// SPEC section 3, `refresh`: anyone can call it, so neither a starved lookup nor a resolver's malformed
/// answer may decide an agent's enrolment. The lookups here go through test doubles (test/utils/
/// LookupDoubles.sol); the same paths on the real Sepolia contracts are in test/fork/EnrollLiveFork.t.sol.
contract RefreshLookupsTest is Test {
    bytes constant NAME = hex"056672657368076e616d657461670365746800"; // fresh.nametag.eth
    uint256 constant AGENT_ID = 7;
    uint256 constant LOOKUP_COST = 370_000; // near LOOKUP_GAS, far above a real resolver's ~70k, so starving one pays

    address account = makeAddr("account");
    CostlyResolver resolver;
    TestIdentityRegistry registry;
    NametagHook hook;
    bytes32 node;

    function setUp() public {
        // Universal Resolver -> resolver proxy -> resolver: the call depth of a real Sepolia lookup, short of
        // the Universal Resolver's own proxy.
        resolver = CostlyResolver(address(new ForwardingProxy(address(new CostlyResolver(LOOKUP_COST, account)))));
        TestUniversalResolver ur = new TestUniversalResolver(resolver);
        registry = new TestIdentityRegistry(account, "fresh.nametag.eth");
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

    /// A slow but honest resolver (it needs `LOOKUP_COST`, within `LOOKUP_GAS`) never gets its agent
    /// unenrolled, whatever gas the caller sends. Each frame between the hook and the starved code keeps
    /// 1/64 of its gas, so with the resolver behind a proxy, as on Sepolia, a starved lookup leaves the hook
    /// enough gas to unenroll. Only `REFRESH_MIN_GAS`, which gives every lookup exactly `LOOKUP_GAS`, stops
    /// that: without it this test fails.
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
        resolver.setMode(CostlyResolver.Mode.MalformedText);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    /// Review finding (module 2, second round): a resolver answering with a huge return value or revert
    /// reason, sized to the gas left, ran the Universal Resolver out of gas, and the hook's old 1/63 check
    /// turned that into a revert of `refresh` at any gas limit, so the stale enrolment stayed. With the
    /// minimum gas in place, any failed lookup is now a failed check.
    function test_aReturnBombIsAFailedCheckAtAnyGas() public {
        _bombAtSeveralGasLimits(CostlyResolver.Mode.ReturnBomb);
    }

    function test_aRevertBombIsAFailedCheckAtAnyGas() public {
        _bombAtSeveralGasLimits(CostlyResolver.Mode.RevertBomb);
    }

    /// The hook copies at most `MAX_ANSWER` bytes of any answer, so an answer too big for it to copy cannot
    /// make it run out of gas. A longer answer, even a valid one, is a failed check.
    function test_anAnswerLongerThanTheHookReadsIsAFailedCheck() public {
        resolver.setMode(CostlyResolver.Mode.LongText);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    /// Review finding (module 2, third round): a resolver that answers honestly but first burns all the gas
    /// it is given left the hook about 1/4096 of its gas after two lookups, too little to finish, so
    /// `refresh` reverted and a stale enrolment stayed. Each lookup now gets `LOOKUP_GAS` and no more.
    function test_aResolverBurningItsGasCannotKeepAStaleEnrolment() public {
        registry.transfer(makeAddr("buyer")); // the account no longer owns its agentId: the enrolment is stale
        resolver.setMode(CostlyResolver.Mode.GasBurn);
        uint256[4] memory limits = [uint256(2_100_000), 5_000_000, 15_000_000, 29_000_000];
        uint256 snap = vm.snapshotState();
        for (uint256 i; i < limits.length; ++i) {
            (bool ok,) = address(hook).call{gas: limits[i]}(abi.encodeCall(NametagHook.refresh, (node)));
            assertTrue(ok, "a resolver made refresh revert");
            assertFalse(hook.agentOf(node).enrolled, "a resolver kept a stale enrolment alive");
            vm.revertToState(snap);
        }
    }

    function test_anAnswerTooShortForAnOffsetIsAFailedCheck() public {
        resolver.setMode(CostlyResolver.Mode.ShortText);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    function test_anAnswerWhoseOffsetPointsPastItsEndIsAFailedCheck() public {
        resolver.setMode(CostlyResolver.Mode.HugeOffset);
        hook.refresh(node);
        assertFalse(hook.agentOf(node).enrolled);
    }

    function _bombAtSeveralGasLimits(CostlyResolver.Mode mode) internal {
        hook.refresh(node); // an honest refresh first, so storage is warm and the gas sizes repeat
        resolver.setMode(mode);
        uint256[4] memory limits = [uint256(2_100_000), 5_000_000, 15_000_000, 29_000_000];
        uint256 snap = vm.snapshotState();
        for (uint256 i; i < limits.length; ++i) {
            (bool ok,) = address(hook).call{gas: limits[i]}(abi.encodeCall(NametagHook.refresh, (node)));
            assertTrue(ok, "a resolver made refresh revert");
            assertFalse(hook.agentOf(node).enrolled, "a resolver kept a stale enrolment alive");
            vm.revertToState(snap);
        }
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
