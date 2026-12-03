// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {IPoolInitializer_v4} from "@uniswap/v4-periphery/src/interfaces/IPoolInitializer_v4.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";

import {NametagHook} from "../src/NametagHook.sol";
import {TestToken} from "../src/TestToken.sol";
import {IUniversalResolver} from "../src/interfaces/IUniversalResolver.sol";
import {IERC8004Identity} from "../src/interfaces/IERC8004Identity.sol";

/// @notice Deploys Nametag on Sepolia (SPEC section 3): the two test tokens, the hook at a mined CREATE2
///         address, the dynamic-fee pool it is bound to, and the project's seeded full-range LP position.
///         Every external address comes from deployments/sepolia.json; the results are written back to it
///         under `.nametag.pool`, only by a run that broadcasts (or to `DEPLOY_OUT`, for a rehearsal).
/// @dev    Run: `forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --verify` (README). The
///         deployer key is read from `DEPLOYER_PRIVATE_KEY` and must be the owner of the parent name.
///         Forge runs the script, and so writes the file, before it sends the transactions: after the
///         broadcast, `npm run check:deployments` confirms every address has code. Rehearse on an anvil
///         fork started with `--chain-id 31337`, so its receipts land in broadcast/…/31337/ (gitignored),
///         never beside the real Sepolia run.
contract Deploy is Script {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    int24 constant TICK_SPACING = 60;

    // Test tokens (labelled stand-ins, SPEC section 6). Faucet: 1,000 ntUSD or 1 ntETH per claim.
    uint8 constant USD_DECIMALS = 6;
    uint8 constant ETH_DECIMALS = 18;
    uint256 constant USD_FAUCET = 1_000e6; // ntUSD base units, 6 decimals
    uint256 constant ETH_FAUCET = 1e18; // ntETH base units, 18 decimals
    uint256 constant USD_SUPPLY = 1_000_000_000e6; // ntUSD base units, 6 decimals: to the deployer
    uint256 constant ETH_SUPPLY = 1_000_000e18; // ntETH base units, 18 decimals: to the deployer

    // Starting price 1 ntETH = 2,000 ntUSD, as base units: 1e18 ntETH units = 2,000e6 ntUSD units.
    uint256 constant PRICE_ETH_UNITS = 1e18; // ntETH base units, 18 decimals
    uint256 constant PRICE_USD_UNITS = 2_000e6; // ntUSD base units, 6 decimals

    // Seeded full-range position: about 2,000,000 ntUSD and 1,000 ntETH.
    uint256 constant SEED_USD = 2_000_000e6; // ntUSD base units, 6 decimals
    uint256 constant SEED_ETH = 1_000e18; // ntETH base units, 18 decimals

    // `minAmount0` is about 1 USD of token0 (SPEC section 4): 1 ntUSD, or 0.0005 ntETH at the start price.
    uint128 constant MIN_AMOUNT0_USD = 1e6; // ntUSD base units, 6 decimals
    uint128 constant MIN_AMOUNT0_ETH = 5e14; // ntETH base units, 18 decimals

    struct Ext {
        IPoolManager manager;
        IPositionManager positionManager;
        address permit2;
        IUniversalResolver ensResolver;
        IERC8004Identity identityRegistry;
        bytes registryInterop;
        address[] routers;
        address owner;
    }

    struct Out {
        TestToken ntUSD;
        TestToken ntETH;
        Currency currency0;
        Currency currency1;
        NametagHook hook;
        PoolKey key;
        uint160 sqrtPriceX96;
        uint128 liquidity;
        uint256 tokenId;
    }

    function run() external {
        _refuseLocalForkUnderPublicId();
        string memory d = vm.readFile("deployments/sepolia.json");
        Ext memory x = _ext(d);
        uint256 pk = _deployerKey();
        address deployer = vm.addr(pk);
        require(deployer == x.owner, "DEPLOYER_PRIVATE_KEY is not the parent name's owner");
        require(!vm.keyExistsJson(d, ".nametag.pool"), "already deployed: .nametag.pool exists");

        Out memory o;
        vm.startBroadcast(pk);
        o.ntUSD = new TestToken("Nametag test USD", "ntUSD", USD_DECIMALS, USD_FAUCET, deployer, USD_SUPPLY);
        o.ntETH = new TestToken("Nametag test ETH", "ntETH", ETH_DECIMALS, ETH_FAUCET, deployer, ETH_SUPPLY);
        vm.stopBroadcast();

        bool usdIs0 = address(o.ntUSD) < address(o.ntETH);
        (o.currency0, o.currency1) = usdIs0
            ? (Currency.wrap(address(o.ntUSD)), Currency.wrap(address(o.ntETH)))
            : (Currency.wrap(address(o.ntETH)), Currency.wrap(address(o.ntUSD)));

        NametagHook.Params memory p = _params(usdIs0 ? MIN_AMOUNT0_USD : MIN_AMOUNT0_ETH);
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG);
        (address want, bytes32 salt) =
            HookMiner.find(CREATE2_FACTORY, flags, type(NametagHook).creationCode, _hookArgs(x, o, p));

        vm.startBroadcast(pk);
        o.hook = _deployHook(x, o, p, salt);
        require(address(o.hook) == want, "hook address mismatch");

        o.key = PoolKey({
            currency0: o.currency0,
            currency1: o.currency1,
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(o.hook))
        });
        // price = token1 base units per token0 base unit; sqrtPriceX96 = sqrt(price) * 2^96.
        o.sqrtPriceX96 = usdIs0
            ? uint160(Math.sqrt(PRICE_ETH_UNITS * 2 ** 192 / PRICE_USD_UNITS))
            : uint160(Math.sqrt(PRICE_USD_UNITS * 2 ** 192 / PRICE_ETH_UNITS));
        (uint256 amount0, uint256 amount1) = usdIs0 ? (SEED_USD, SEED_ETH) : (SEED_ETH, SEED_USD);
        _approve(x, Currency.unwrap(o.currency0));
        _approve(x, Currency.unwrap(o.currency1));
        (o.liquidity, o.tokenId) = _initAndSeed(x, o, deployer, amount0, amount1);
        vm.stopBroadcast();

        _check(x, o);
        _write(o, p.minAmount0);
    }

    // ---------------------------------------------------------------- steps

    /// @dev An anvil fork keeps the forked chain's id unless started with `--chain-id`, so a rehearsal's
    ///      broadcast would land in broadcast/…/11155111/ beside the real run, with receipts that do not
    ///      exist on Sepolia. Only anvil answers `anvil_nodeInfo`: refuse to broadcast there unless the
    ///      chain id is anvil's own 31337 (gitignored).
    function _refuseLocalForkUnderPublicId() internal {
        if (!vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || block.chainid == 31337) return;
        try vm.rpc("anvil_nodeInfo", "[]") returns (bytes memory) {
            revert("local anvil fork with a public chain id: restart it with --chain-id 31337");
        } catch {}
    }

    function _hookArgs(Ext memory x, Out memory o, NametagHook.Params memory p) internal pure returns (bytes memory) {
        return abi.encode(
            x.manager,
            o.currency0,
            o.currency1,
            TICK_SPACING,
            x.ensResolver,
            x.identityRegistry,
            x.registryInterop,
            x.routers,
            p
        );
    }

    /// @dev Through the CREATE2 deployer proxy (forge's default for `new C{salt: s}` under broadcast), so
    ///      the address is the one `HookMiner.find` mined against `CREATE2_FACTORY`.
    function _deployHook(Ext memory x, Out memory o, NametagHook.Params memory p, bytes32 salt)
        internal
        returns (NametagHook)
    {
        return new NametagHook{salt: salt}(
            x.manager,
            o.currency0,
            o.currency1,
            TICK_SPACING,
            x.ensResolver,
            x.identityRegistry,
            x.registryInterop,
            x.routers,
            p
        );
    }

    function _approve(Ext memory x, address token) internal {
        IERC20(token).approve(x.permit2, type(uint256).max);
        IAllowanceTransfer(x.permit2).approve(token, address(x.positionManager), type(uint160).max, type(uint48).max);
    }

    /// @dev One PositionManager multicall: initialise the pool (the hook's beforeInitialize binds it), then
    ///      mint the full-range position and settle both tokens through Permit2.
    function _initAndSeed(Ext memory x, Out memory o, address recipient, uint256 amount0, uint256 amount1)
        internal
        returns (uint128 liquidity, uint256 tokenId)
    {
        int24 lower = TickMath.minUsableTick(TICK_SPACING);
        int24 upper = TickMath.maxUsableTick(TICK_SPACING);
        liquidity = LiquidityAmounts.getLiquidityForAmounts(
            o.sqrtPriceX96, TickMath.getSqrtPriceAtTick(lower), TickMath.getSqrtPriceAtTick(upper), amount0, amount1
        );
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(o.key, lower, upper, uint256(liquidity), uint128(amount0 + 1), uint128(amount1 + 1), recipient, "");
        params[1] = abi.encode(o.currency0, o.currency1);

        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IPoolInitializer_v4.initializePool, (o.key, o.sqrtPriceX96));
        calls[1] = abi.encodeCall(IPositionManager.modifyLiquidities, (abi.encode(actions, params), block.timestamp + 3600));
        tokenId = x.positionManager.nextTokenId();
        x.positionManager.multicall(calls);
    }

    function _check(Ext memory x, Out memory o) internal view {
        PoolId id = o.key.toId();
        require(PoolId.unwrap(id) == PoolId.unwrap(o.hook.poolId()), "pool id differs from the hook's");
        require(o.hook.poolInitialized(), "hook did not bind the pool");
        (uint160 sqrtPriceX96,,,) = x.manager.getSlot0(id);
        require(sqrtPriceX96 == o.sqrtPriceX96, "pool not initialised at the start price");
        require(x.manager.getLiquidity(id) == o.liquidity, "seeded liquidity missing");
        require(IERC721(address(x.positionManager)).ownerOf(o.tokenId) == x.owner, "position not owned by the deployer");
        console2.log("hook", address(o.hook));
        console2.log("ntUSD", address(o.ntUSD));
        console2.log("ntETH", address(o.ntETH));
        console2.log("position tokenId", o.tokenId);
        console2.log("liquidity", uint256(o.liquidity));
    }

    function _write(Out memory o, uint128 minAmount0) internal {
        string memory out = vm.envOr("DEPLOY_OUT", string(""));
        if (bytes(out).length == 0) {
            // A simulation (no --broadcast) never writes the real file: its addresses have no code.
            if (!vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) {
                console2.log("simulation only: deployments/sepolia.json is not written");
                return;
            }
            out = "deployments/sepolia.json";
        }
        string memory j = "pool";
        vm.serializeAddress(j, "hook", address(o.hook));
        vm.serializeAddress(j, "ntUSD", address(o.ntUSD));
        vm.serializeAddress(j, "ntETH", address(o.ntETH));
        vm.serializeAddress(j, "currency0", Currency.unwrap(o.currency0));
        vm.serializeAddress(j, "currency1", Currency.unwrap(o.currency1));
        vm.serializeInt(j, "tickSpacing", TICK_SPACING);
        vm.serializeUint(j, "fee", LPFeeLibrary.DYNAMIC_FEE_FLAG);
        vm.serializeBytes32(j, "poolId", PoolId.unwrap(o.key.toId()));
        vm.serializeString(j, "sqrtPriceX96", vm.toString(o.sqrtPriceX96));
        vm.serializeString(j, "minAmount0", vm.toString(minAmount0));
        vm.serializeString(j, "positionTokenId", vm.toString(o.tokenId));
        string memory json = vm.serializeUint(j, "deployBlock", block.number);
        vm.writeJson(json, out, ".nametag.pool");
    }

    // ---------------------------------------------------------------- inputs

    function _ext(string memory d) internal pure returns (Ext memory x) {
        x.manager = IPoolManager(vm.parseJsonAddress(d, ".uniswap.poolManager"));
        x.positionManager = IPositionManager(vm.parseJsonAddress(d, ".uniswap.positionManager"));
        x.permit2 = vm.parseJsonAddress(d, ".uniswap.permit2");
        x.ensResolver = IUniversalResolver(vm.parseJsonAddress(d, ".ens.universalResolver"));
        x.identityRegistry = IERC8004Identity(vm.parseJsonAddress(d, ".erc8004.identityRegistry"));
        x.registryInterop = vm.parseJsonBytes(d, ".erc8004.identityRegistryErc7930");
        x.routers = vm.parseJsonAddressArray(d, ".uniswap.universalRouters");
        x.owner = vm.parseJsonAddress(d, ".nametag.parent.owner");
    }

    /// @dev The key comes from the environment (forge loads `.env`) and is never printed.
    function _deployerKey() internal view returns (uint256) {
        string memory k = vm.envString("DEPLOYER_PRIVATE_KEY");
        if (bytes(k).length == 64) k = string.concat("0x", k);
        return vm.parseUint(k);
    }

    /// @dev SPEC section 4 starting parameters; `minAmount0` is about 1 USD of token0.
    function _params(uint128 minAmount0) internal pure returns (NametagHook.Params memory) {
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
            minAmount0: minAmount0
        });
    }
}
