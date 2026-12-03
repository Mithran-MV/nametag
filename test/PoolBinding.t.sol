// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/src/libraries/CustomRevert.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {TestToken} from "../src/TestToken.sol";
import {NametagFixture} from "./utils/NametagFixture.sol";
import {NametagHookHarness} from "./utils/NametagHookHarness.sol";

/// SPEC section 2 (`WrongPool`) and section 3 ("Bound to one pool", immutable parameters).
contract PoolBindingTest is NametagFixture {
    function test_setUpInitialisedTheBoundPool() public view {
        assertTrue(hook.poolInitialized());
        assertEq(_sqrtPrice(), SQRT_PRICE_1_1);
    }

    function test_revertsWrongPool_secondInitialisation() public {
        // Same currencies, same hook, a different tick spacing: a second pool for this hook.
        PoolKey memory other = _key(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 10);
        vm.expectRevert(
            _hookRevert(IHooks.beforeInitialize.selector, abi.encodeWithSelector(NametagHook.WrongPool.selector))
        );
        manager.initialize(other, SQRT_PRICE_1_1);
    }

    function test_revertsWrongPool_staticFee() public {
        NametagHookHarness fresh = _freshHook(0x5555);
        PoolKey memory k = PoolKey(currency0, currency1, 3_000, TICK_SPACING, IHooks(address(fresh)));
        vm.expectRevert(_wrapped(address(fresh), NametagHook.WrongPool.selector));
        manager.initialize(k, SQRT_PRICE_1_1);
    }

    function test_revertsWrongPool_wrongTickSpacing() public {
        NametagHookHarness fresh = _freshHook(0x5556);
        PoolKey memory k = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 10, IHooks(address(fresh)));
        vm.expectRevert(_wrapped(address(fresh), NametagHook.WrongPool.selector));
        manager.initialize(k, SQRT_PRICE_1_1);
    }

    function test_revertsWrongPool_wrongCurrency() public {
        NametagHookHarness fresh = _freshHook(0x5557);
        TestToken junk = new TestToken("Junk", "JUNK", 18, ONE, address(this), SUPPLY);
        (Currency a, Currency b) = address(junk) < Currency.unwrap(currency1)
            ? (Currency.wrap(address(junk)), currency1)
            : (currency1, Currency.wrap(address(junk)));
        PoolKey memory k = PoolKey(a, b, LPFeeLibrary.DYNAMIC_FEE_FLAG, TICK_SPACING, IHooks(address(fresh)));
        vm.expectRevert(_wrapped(address(fresh), NametagHook.WrongPool.selector));
        manager.initialize(k, SQRT_PRICE_1_1);
    }

    function test_freshHookInitialisesItsOwnPoolOnce() public {
        NametagHookHarness fresh = _freshHook(0x5558);
        PoolKey memory k =
            PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, TICK_SPACING, IHooks(address(fresh)));
        manager.initialize(k, SQRT_PRICE_1_1);
        assertTrue(fresh.poolInitialized());
    }

    function test_constructorRejectsBadParams() public {
        NametagHook.Params memory p = defaultParams();
        p.R = p.W + 1; // the window plus its closing price must fit in the ring buffer
        _expectInvalid(p);

        p = defaultParams();
        p.C = 0;
        _expectInvalid(p);

        p = defaultParams();
        p.feeAnon = uint24(LPFeeLibrary.MAX_LP_FEE + 1);
        _expectInvalid(p);

        p = defaultParams();
        p.FLOOR = 0;
        _expectInvalid(p);

        p = defaultParams();
        p.thetaBps = 10_000;
        _expectInvalid(p);

        p = defaultParams();
        p.K = 0;
        _expectInvalid(p);
    }

    /// Review finding: a 100% fee breaks exact-output swaps in v4, a tier order that rewards worse
    /// standing makes no sense, and GOOD at or below FLOOR would trust an agent about to be blocked.
    function test_constructorRejectsFeesAndThresholdsOutOfOrder() public {
        NametagHook.Params memory p = defaultParams();
        p.feeAnon = uint24(LPFeeLibrary.MAX_LP_FEE); // 100%
        _expectInvalid(p);

        p = defaultParams();
        p.feeTrusted = p.feeBase + 1; // trusted must not pay more than base
        _expectInvalid(p);

        p = defaultParams();
        p.feeBase = p.feeAnon + 1; // base must not pay more than anon
        _expectInvalid(p);

        p = defaultParams();
        p.GOOD = p.FLOOR; // GOOD must be above FLOOR
        _expectInvalid(p);
    }

    function test_constructorRejectsUnsortedCurrencies() public {
        (bool ok, bytes memory ret) =
            _tryDeploy(0x6000, currency1, currency0, TICK_SPACING, _routers(), defaultParams());
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(NametagHook.InvalidParams.selector));
    }

    function test_paramsAreReadable() public view {
        NametagHook.Params memory p = hook.params();
        assertEq(p.feeAnon, FEE_ANON);
        assertEq(p.feeBase, FEE_BASE);
        assertEq(p.feeTrusted, FEE_TRUSTED);
        assertEq(p.W, 5);
        assertEq(p.R, 64);
        assertTrue(hook.isRouter(address(msRouter)));
        assertFalse(hook.isRouter(address(swapRouter)));
    }

    // ---------------------------------------------------------------- helpers

    function _freshHook(uint16 namespace) internal returns (NametagHookHarness) {
        return _deployHook(namespace, currency0, currency1, TICK_SPACING, _routers(), defaultParams());
    }

    function _wrapped(address target, bytes4 reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            target,
            IHooks.beforeInitialize.selector,
            abi.encodeWithSelector(reason),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    function _expectInvalid(NametagHook.Params memory p) internal {
        (bool ok, bytes memory ret) = _tryDeploy(0x6001, currency0, currency1, TICK_SPACING, _routers(), p);
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(NametagHook.InvalidParams.selector));
    }
}
