// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, Vm} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {V4PoolManagerDeployer} from "hookmate/artifacts/V4PoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {CustomRevert} from "v4-core/src/libraries/CustomRevert.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "v4-core/src/types/PoolOperation.sol";

import {NametagHook} from "../../src/NametagHook.sol";
import {TestToken} from "../../src/TestToken.sol";
import {NametagHookHarness} from "./NametagHookHarness.sol";
import {MsgSenderRouter, ReentrantRouter} from "./Routers.sol";

/// @notice Local v4 PoolManager, the v4-core test routers, two TestTokens, the Nametag pool
///         (dynamic fee, tick spacing 60, price 1:1) with liquidity, and four funded actors.
abstract contract NametagFixture is Test {
    using StateLibrary for IPoolManager;

    // 1:1 price as sqrtPriceX96.
    uint160 constant SQRT_PRICE_1_1 = 79228162514264337593543950336;
    uint160 constant MIN_LIMIT = TickMath.MIN_SQRT_PRICE + 1;
    uint160 constant MAX_LIMIT = TickMath.MAX_SQRT_PRICE - 1;
    int24 constant TICK_SPACING = 60;

    // SPEC section 4 starting fees, in hundredths of a bip.
    uint24 constant FEE_ANON = 10_000;
    uint24 constant FEE_BASE = 3_000;
    uint24 constant FEE_TRUSTED = 500;

    // Both test tokens use 18 decimals here. 1 token = 1e18 base units.
    uint256 constant ONE = 1e18;
    uint256 constant SUPPLY = 1e30; // 1e12 tokens (18 decimals) minted to this contract
    uint256 constant ACTOR_FUNDS = 1e26; // 1e8 tokens (18 decimals) per actor, per token
    int256 constant LIQUIDITY = 1e22; // liquidity units for the seeded LP position, ticks -60000..60000

    bytes32 constant SWAP_EVENT = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");

    IPoolManager manager;
    PoolSwapTest swapRouter;
    PoolModifyLiquidityTest lpRouter;
    MsgSenderRouter msRouter;
    ReentrantRouter reRouter; // allowlisted too: it re-enters the hook from msgSender()
    TestToken tokenA;
    TestToken tokenB;
    Currency currency0;
    Currency currency1;
    NametagHookHarness hook;
    PoolKey key;
    PoolId poolId;

    address steady = makeAddr("steady");
    address sniper = makeAddr("sniper");
    address mover = makeAddr("mover");
    address stranger = makeAddr("stranger");

    // Labels stand in for ENS namehashes; the hook treats a node as an opaque bytes32.
    bytes32 constant STEADY = keccak256("steady.nametag.eth");
    bytes32 constant SNIPER = keccak256("sniper.nametag.eth");
    uint256 constant STEADY_ID = 11;
    uint256 constant SNIPER_ID = 12;

    // Smallest trade that is graded: 1e15 base units = 0.001 token (18 decimals).
    uint128 constant MIN_AMOUNT0 = 1e15;

    function defaultParams() internal pure virtual returns (NametagHook.Params memory) {
        return NametagHook.Params({
            feeAnon: FEE_ANON,
            feeBase: FEE_BASE,
            feeTrusted: FEE_TRUSTED,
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
            minAmount0: MIN_AMOUNT0
        });
    }

    function setUp() public virtual {
        vm.roll(1_000);
        vm.warp(1_765_000_000);
        manager = IPoolManager(V4PoolManagerDeployer.deploy(address(this)));
        swapRouter = new PoolSwapTest(manager);
        lpRouter = new PoolModifyLiquidityTest(manager);
        msRouter = new MsgSenderRouter(manager);
        reRouter = new ReentrantRouter(manager);

        tokenA = new TestToken("Nametag test A", "ntA", 18, ONE, address(this), SUPPLY);
        tokenB = new TestToken("Nametag test B", "ntB", 18, ONE, address(this), SUPPLY);
        (currency0, currency1) = address(tokenA) < address(tokenB)
            ? (Currency.wrap(address(tokenA)), Currency.wrap(address(tokenB)))
            : (Currency.wrap(address(tokenB)), Currency.wrap(address(tokenA)));

        hook = _deployHook(0x4444, currency0, currency1, TICK_SPACING, _routers(), defaultParams());
        key = _key(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, TICK_SPACING);
        poolId = key.toId();
        manager.initialize(key, SQRT_PRICE_1_1);

        tokenA.approve(address(lpRouter), type(uint256).max);
        tokenB.approve(address(lpRouter), type(uint256).max);
        lpRouter.modifyLiquidity(
            key, ModifyLiquidityParams({tickLower: -60_000, tickUpper: 60_000, liquidityDelta: LIQUIDITY, salt: 0}), ""
        );

        _fund(steady);
        _fund(sniper);
        _fund(mover);
        _fund(stranger);
    }

    // ---------------------------------------------------------------- deploy helpers

    function _routers() internal view returns (address[] memory routers) {
        routers = new address[](2);
        routers[0] = address(msRouter);
        routers[1] = address(reRouter);
    }

    function _flagsAt(uint16 namespace) internal pure returns (address) {
        return address(
            uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG)
                ^ (uint160(namespace) << 144)
        );
    }

    function _deployHook(
        uint16 namespace,
        Currency c0,
        Currency c1,
        int24 tickSpacing,
        address[] memory routers,
        NametagHook.Params memory p
    ) internal returns (NametagHookHarness) {
        address at = _flagsAt(namespace);
        deployCodeTo("NametagHookHarness.sol:NametagHookHarness", _ctorArgs(c0, c1, tickSpacing, routers, p), at);
        return NametagHookHarness(at);
    }

    /// @dev Runs the constructor at a flags address and returns its revert data (empty on success).
    function _tryDeploy(
        uint16 namespace,
        Currency c0,
        Currency c1,
        int24 tickSpacing,
        address[] memory routers,
        NametagHook.Params memory p
    ) internal returns (bool ok, bytes memory ret) {
        address at = _flagsAt(namespace);
        bytes memory creation = vm.getCode("NametagHookHarness.sol:NametagHookHarness");
        vm.etch(at, abi.encodePacked(creation, _ctorArgs(c0, c1, tickSpacing, routers, p)));
        (ok, ret) = at.call("");
    }

    /// @dev Local tests never call `enroll` (the harness enrolls directly), so no ENS resolver or ERC-8004
    ///      registry is passed. The fork tests in test/fork/ use the real Sepolia ones.
    function _ctorArgs(
        Currency c0,
        Currency c1,
        int24 tickSpacing,
        address[] memory routers,
        NametagHook.Params memory p
    ) internal view returns (bytes memory) {
        return abi.encode(manager, c0, c1, tickSpacing, address(0), address(0), bytes(""), routers, p);
    }

    function _key(Currency c0, Currency c1, uint24 fee, int24 tickSpacing) internal view returns (PoolKey memory) {
        return PoolKey({currency0: c0, currency1: c1, fee: fee, tickSpacing: tickSpacing, hooks: IHooks(address(hook))});
    }

    function _fund(address who) internal {
        tokenA.transfer(who, ACTOR_FUNDS);
        tokenB.transfer(who, ACTOR_FUNDS);
        vm.startPrank(who);
        tokenA.approve(address(swapRouter), type(uint256).max);
        tokenB.approve(address(swapRouter), type(uint256).max);
        tokenA.approve(address(msRouter), type(uint256).max);
        tokenB.approve(address(msRouter), type(uint256).max);
        tokenA.approve(address(reRouter), type(uint256).max);
        tokenB.approve(address(reRouter), type(uint256).max);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- swap helpers

    function _id(bytes32 node) internal pure returns (bytes memory) {
        return abi.encode(node);
    }

    function _params(bool zeroForOne, int256 amountSpecified) internal pure returns (SwapParams memory) {
        return SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: amountSpecified,
            sqrtPriceLimitX96: zeroForOne ? MIN_LIMIT : MAX_LIMIT
        });
    }

    /// @dev Swap through PoolSwapTest, which is not on the allowlist, so the hook binds `tx.origin`.
    function _swap(address who, bool zeroForOne, int256 amountSpecified, bytes memory hookData)
        internal
        returns (BalanceDelta)
    {
        vm.prank(who, who);
        return
            swapRouter.swap(
                key, _params(zeroForOne, amountSpecified), PoolSwapTest.TestSettings(false, false), hookData
            );
    }

    /// @dev Swaps and returns the LP fee the PoolManager applied, read from its own `Swap` event.
    function _swapFee(address who, bool zeroForOne, int256 amountSpecified, bytes memory hookData)
        internal
        returns (uint24)
    {
        vm.recordLogs();
        _swap(who, zeroForOne, amountSpecified, hookData);
        return _feeFromLogs(vm.getRecordedLogs());
    }

    function _feeFromLogs(Vm.Log[] memory logs) internal view returns (uint24 fee) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(manager) && logs[i].topics[0] == SWAP_EVENT) {
                (,,,,, fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
                return fee;
            }
        }
        revert("no Swap event");
    }

    /// @dev v4 wraps a hook revert as WrappedError(hook, callback selector, reason, HookCallFailed()).
    function _hookRevert(bytes4 callback, bytes memory reason) internal view returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            address(hook),
            callback,
            reason,
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    function _sqrtPrice() internal view returns (uint160 sqrtPriceX96) {
        (sqrtPriceX96,,,) = manager.getSlot0(poolId);
    }

    function _nextBlock() internal {
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 12);
    }

    function _rollBlocks(uint256 n) internal {
        vm.roll(block.number + n);
        vm.warp(block.timestamp + 12 * n);
    }
}
