// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {V4PoolManagerDeployer} from "hookmate/artifacts/V4PoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {SqrtPriceMath} from "v4-core/src/libraries/SqrtPriceMath.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "v4-core/src/types/PoolOperation.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {NametagHook} from "../../src/NametagHook.sol";
import {TestToken} from "../../src/TestToken.sol";
import {NametagHookHarness} from "../utils/NametagHookHarness.sol";

/// @notice The LP simulation (docs/decisions/ADR-0007). One seed fixes a fair-price path and a list of trade
///         intents; every pool gets the same list. Three pools share one local PoolManager, each with the live
///         pool's tokens, start price and full-range liquidity:
///         0 `static`: a plain v4 pool at a fixed 0.30%, no hook;
///         1 `nametag`: the Nametag hook with the live parameters, where a blocked agent trades with no name;
///         2 `nametag-rotate`: the same hook, where a blocked agent comes back as a brand-new identity.
///         For every swap it records the LP's fee (from the pool's fee growth) and the LP's net result: what
///         the pool received minus what it paid out, valued at the fair price `horizon` blocks later. Never
///         deployed; driven block by block by script/Simulate.s.sol and test/sim/Simulation.t.sol.
contract SimEngine {
    using StateLibrary for IPoolManager;

    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant Q96 = 1 << 96;
    uint256 internal constant Q128 = 1 << 128;
    int24 internal constant TICK_SPACING = 60;
    uint24 internal constant STATIC_FEE = 3_000;
    uint24 internal constant FLAT_FEE = 10_000; // the flat 1.00% pool (ADR-0007 addendum)
    uint256 internal constant POOLS = 4; // static, nametag, nametag-rotate, flat-1pct
    uint256 internal constant FLAT = 3;
    uint256 internal constant FLOWS = 4;
    uint8 internal constant HONEST = 0;
    uint8 internal constant INFORMED = 1;
    uint8 internal constant ANONYMOUS = 2;
    uint8 internal constant ARBITRAGEUR = 3;
    uint8 internal constant TRUSTED = 3; // NametagHook.Tier.TRUSTED
    // Live seed (script/Deploy.s.sol): 2,000,000 ntUSD (6 decimals) and 1,000 ntETH (18 decimals).
    uint256 internal constant SEED_USD = 2_000_000e6;
    uint256 internal constant SEED_ETH = 1_000e18;
    // Every account gets more than it can spend: 1e12 ntUSD and 1e12 ntETH.
    uint256 internal constant FUNDS_USD = 1e18;
    uint256 internal constant FUNDS_ETH = 1e30;
    int256 internal constant ARB_IN = -1e30; // exact input, stopped by the price limit long before it is used

    bytes32 internal constant GRADED = keccak256("Graded(bytes32,bool,int32,uint32,uint128)");
    bytes32 internal constant BLOCKED = keccak256("AgentBlocked(bytes32)");
    bytes32 internal constant PRICED = keccak256("SwapPriced(bytes32,uint8,uint24,uint128)");
    bytes32 internal constant EXPIRED = keccak256("GradeExpired(bytes32)");
    bytes32 internal constant SWAP = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");

    struct Config {
        uint256 seed;
        uint16 namespace; // keeps each engine's hook addresses apart within one script run
        uint32 blocks; // blocks with trades; then `tail` blocks with only the arbitrageur and the keeper
        uint32 tail;
        uint32 horizon; // markout horizon, blocks
        uint32 diffusionPpb; // largest uniform fair-price step per block, parts per billion
        uint32 newsPpm; // news probability per block, parts per million
        uint32 jumpPpb; // news size, parts per billion
        uint8 honest; // number of honest named agents
        uint32 honestPpm; // each honest agent's trade probability per block, parts per million
        uint32 anonPpm; // the anonymous trader's trade probability per block
        uint128 sizeMin; // honest and anonymous trade sizes, ntUSD base units (6 decimals)
        uint128 sizeMax;
        uint128 informedSize; // ntUSD base units (6 decimals)
        uint32 seriesEvery; // blocks between points of the cumulative LP-net series
        uint160 sqrtPriceX96; // start price, from deployments/sepolia.json
        NametagHook.Params params; // the live hook's parameters
    }

    struct Tally {
        uint32 trades;
        uint256 volume0; // |token0| traded, ntUSD base units
        int256 fees; // LP fees, ntUSD base units at the markout price
        int256 net; // LP net (fees included), ntUSD base units at the markout price
    }

    struct Grades {
        uint32 honestGraded;
        uint32 honestToxic;
        uint32 informedGraded;
        uint32 informedToxic;
        uint32 honestBlocked;
        uint32 informedBlocked;
        uint32 honestNamedTrades; // honest swaps priced under a name
        uint32 honestTrusted; // of those, priced TRUSTED
        uint32 identities; // identities enrolled, the starting ones included
        uint32 expired;
        uint32 informedSkipped; // informed intents not traded: blocked, and news too small to pay 1.00%
    }

    struct Id {
        address account;
        bytes32 node;
    }

    struct Intent {
        uint8 slot; // 0..honest-1 honest, honest = informed, honest + 1 = anonymous
        bool zeroForOne;
        uint128 size;
    }

    Config internal cfg;
    IPoolManager public manager;
    PoolSwapTest public swapRouter;
    PoolModifyLiquidityTest public lpRouter;
    TestToken public usd;
    TestToken public eth;
    NametagHookHarness[2] public hooks;
    PoolKey[4] internal keys;
    PoolId[4] public poolIds;
    uint128 public liquidity;
    int256[2][4] internal deposit; // what the LP paid in, per pool and token

    uint256[] internal fair; // fair price per block, token1 base units per token0 base unit, X96
    int8[] internal news; // the news that lands at the start of each block: -1, 0 or +1
    uint256 public current; // the last block stepped

    Tally[4][4] internal tallies;
    Grades[4] internal grades;
    int256[4] internal cumNet;
    int256[2][4] internal lpSum; // sum over swaps of what the pool received, per token
    uint32[4] internal offFee; // swaps in a pool with no hook charged anything but its fixed fee
    int256[][4] internal series;
    Id[][4] internal ids; // per pool, per agent slot: the identity it trades as now
    mapping(bytes32 => uint8) internal kindOf; // node => 1 honest, 2 informed
    uint256 internal nextAgentId;
    address internal anonTrader;
    address internal arbitrageur;

    constructor(Config memory c) {
        cfg = c;
    }

    // ------------------------------------------------------------------ set-up

    function setUp() external {
        require(address(manager) == address(0), "set up twice");
        vm.roll(1_000);
        vm.warp(1_765_000_000);
        manager = IPoolManager(V4PoolManagerDeployer.deploy(address(this)));
        swapRouter = new PoolSwapTest(manager);
        lpRouter = new PoolModifyLiquidityTest(manager);
        _tokens();
        Currency c0 = Currency.wrap(address(usd));
        Currency c1 = Currency.wrap(address(eth));
        keys[0] = PoolKey(c0, c1, STATIC_FEE, TICK_SPACING, IHooks(address(0)));
        for (uint256 k; k < 2; ++k) {
            hooks[k] = _deployHook(uint16(uint256(cfg.namespace) * 2 + k), c0, c1);
            keys[k + 1] = PoolKey(c0, c1, LPFeeLibrary.DYNAMIC_FEE_FLAG, TICK_SPACING, IHooks(address(hooks[k])));
        }
        keys[FLAT] = PoolKey(c0, c1, FLAT_FEE, TICK_SPACING, IHooks(address(0)));
        usd.approve(address(lpRouter), type(uint256).max);
        eth.approve(address(lpRouter), type(uint256).max);
        for (uint256 p; p < POOLS; ++p) _seedPool(p);
        _fairPath();
        _agents();
    }

    /// @dev ntUSD must be token0, as on Sepolia: deploy it at whichever of the next two addresses is lower.
    function _tokens() internal {
        uint64 nonce = vm.getNonce(address(this));
        bool usdFirst = vm.computeCreateAddress(address(this), nonce) < vm.computeCreateAddress(address(this), nonce + 1);
        if (usdFirst) {
            usd = new TestToken("Nametag test USD", "ntUSD", 6, 1_000e6, address(this), FUNDS_USD * 1_000);
            eth = new TestToken("Nametag test ETH", "ntETH", 18, 1e18, address(this), FUNDS_ETH * 1_000);
        } else {
            eth = new TestToken("Nametag test ETH", "ntETH", 18, 1e18, address(this), FUNDS_ETH * 1_000);
            usd = new TestToken("Nametag test USD", "ntUSD", 6, 1_000e6, address(this), FUNDS_USD * 1_000);
        }
        require(address(usd) < address(eth), "ntUSD is not token0");
    }

    /// @dev Like forge-std's deployCodeTo: the hook must sit at an address carrying its permission flags.
    function _deployHook(uint16 namespace, Currency c0, Currency c1) internal returns (NametagHookHarness) {
        address at = address(
            uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG)
                ^ (uint160(namespace) << 144)
        );
        require(at.code.length == 0, "hook address taken");
        NametagHook.Params memory q = cfg.params;
        bytes memory args =
            abi.encode(manager, c0, c1, TICK_SPACING, address(0), address(0), bytes(""), new address[](0), q);
        vm.etch(at, abi.encodePacked(vm.getCode("NametagHookHarness.sol:NametagHookHarness"), args));
        (bool ok, bytes memory runtime) = at.call("");
        require(ok, "hook constructor reverted");
        vm.etch(at, runtime);
        return NametagHookHarness(at);
    }

    /// @dev The live pool's start price and full-range liquidity (script/Deploy.s.sol `_initAndSeed`).
    function _seedPool(uint256 p) internal {
        poolIds[p] = keys[p].toId();
        manager.initialize(keys[p], cfg.sqrtPriceX96);
        int24 lower = TickMath.minUsableTick(TICK_SPACING);
        int24 upper = TickMath.maxUsableTick(TICK_SPACING);
        uint128 l = LiquidityAmounts.getLiquidityForAmounts(
            cfg.sqrtPriceX96, TickMath.getSqrtPriceAtTick(lower), TickMath.getSqrtPriceAtTick(upper), SEED_USD, SEED_ETH
        );
        liquidity = l;
        BalanceDelta d = lpRouter.modifyLiquidity(
            keys[p],
            ModifyLiquidityParams({tickLower: lower, tickUpper: upper, liquidityDelta: int256(uint256(l)), salt: 0}),
            ""
        );
        deposit[p][0] = -int256(d.amount0());
        deposit[p][1] = -int256(d.amount1());
    }

    /// @dev Exogenous fair price: a uniform step within ±diffusion each block, plus news of ±jump with
    ///      probability newsPpm. Known for every block up to the last markout before the run starts.
    function _fairPath() internal {
        uint256 n = uint256(cfg.blocks) + cfg.tail + cfg.horizon + 2;
        uint256 f = FullMath.mulDiv(cfg.sqrtPriceX96, cfg.sqrtPriceX96, Q96);
        fair.push(f);
        news.push(0);
        for (uint256 b = 1; b < n; ++b) {
            uint256 r = _rand("fair", b, 0);
            int256 move = int256(r % (2 * uint256(cfg.diffusionPpb) + 1)) - int256(uint256(cfg.diffusionPpb));
            int8 dir;
            if ((r >> 64) % 1e6 < cfg.newsPpm && b <= cfg.blocks) dir = ((r >> 128) & 1) == 1 ? int8(1) : int8(-1);
            move += int256(dir) * int256(uint256(cfg.jumpPpb));
            f = FullMath.mulDiv(f, uint256(1e9 + move), 1e9);
            fair.push(f);
            news.push(dir);
        }
    }

    /// @dev The same starting identities trade in every pool; each enrolled in both hooks.
    function _agents() internal {
        anonTrader = _fundNew(keccak256("nametag-sim/anonymous"));
        arbitrageur = _fundNew(keccak256("nametag-sim/arbitrageur"));
        uint256 slots = uint256(cfg.honest) + 1;
        for (uint256 s; s < slots; ++s) {
            Id memory id = Id({account: _fundNew(keccak256(abi.encode("nametag-sim/agent", s, 0))), node: _node(s, 0)});
            kindOf[id.node] = s < cfg.honest ? 1 : 2;
            uint256 agentId = ++nextAgentId;
            for (uint256 p; p < POOLS; ++p) {
                ids[p].push(id);
                if (_hooked(p)) {
                    hooks[p - 1].enrollForTest(id.node, id.account, agentId);
                    grades[p].identities++;
                }
            }
        }
    }

    function _node(uint256 slot, uint256 gen) internal pure returns (bytes32) {
        return keccak256(abi.encode("nametag-sim/node", slot, gen));
    }

    function _fundNew(bytes32 salt) internal returns (address who) {
        who = address(uint160(uint256(salt)));
        usd.transfer(who, FUNDS_USD);
        eth.transfer(who, FUNDS_ETH);
        vm.startPrank(who);
        usd.approve(address(swapRouter), type(uint256).max);
        eth.approve(address(swapRouter), type(uint256).max);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ one block

    /// @notice Runs the next block in every pool: the keeper's checkpoint, the arbitrageur, then the
    ///         block's intents in the order the seed gives.
    function step() external {
        uint256 b = ++current;
        require(b <= uint256(cfg.blocks) + cfg.tail, "run is over");
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 12);
        vm.recordLogs();
        for (uint256 p; p < POOLS; ++p) {
            if (_hooked(p) && hooks[p - 1].pendingCount() > 0) hooks[p - 1].checkpoint();
            _arb(p, b);
        }
        if (b <= cfg.blocks) {
            Intent[] memory list = _intents(b);
            for (uint256 p; p < POOLS; ++p) {
                for (uint256 i; i < list.length; ++i) {
                    _trade(p, list[i], b);
                }
            }
        }
        _readLogs(vm.getRecordedLogs());
        if (b % cfg.seriesEvery == 0 || b == uint256(cfg.blocks) + cfg.tail) {
            for (uint256 p; p < POOLS; ++p) series[p].push(cumNet[p]);
        }
    }

    /// @dev Trades the pool's price to the nearest edge of the arbitrageur's no-profit band, fair price
    ///      ± its fee, when the price is outside it. It pays 0.30% in the static pool, 1.00% (ANON) in the
    ///      Nametag pools and 1.00% in the flat pool.
    function _arb(uint256 p, uint256 b) internal {
        uint256 f = fair[b];
        uint256 fee = _hooked(p) ? cfg.params.feeAnon : _fixedFee(p);
        (uint160 sqrtP,,,) = manager.getSlot0(poolIds[p]);
        uint256 price = FullMath.mulDiv(sqrtP, sqrtP, Q96);
        uint256 hi = FullMath.mulDiv(f, 1e6, 1e6 - fee);
        uint256 lo = FullMath.mulDiv(f, 1e6 - fee, 1e6);
        if (price > hi) {
            uint160 limit = uint160(Math.sqrt(hi << 96));
            if (limit < sqrtP) _swap(p, ARBITRAGEUR, arbitrageur, SwapParams(true, ARB_IN, limit), "", b);
        } else if (price < lo) {
            uint160 limit = uint160(Math.sqrt(lo << 96));
            if (limit > sqrtP) _swap(p, ARBITRAGEUR, arbitrageur, SwapParams(false, ARB_IN, limit), "", b);
        }
    }

    /// @dev This block's intents, the same for every pool, shuffled by the seed.
    function _intents(uint256 b) internal view returns (Intent[] memory list) {
        uint256 honest = cfg.honest;
        list = new Intent[](honest + 2);
        uint256 n;
        for (uint256 s; s <= honest + 1; ++s) {
            uint256 r = _rand("intent", b, s);
            if (s == honest) {
                if (news[b + 1] != 0) list[n++] = Intent(uint8(s), news[b + 1] < 0, cfg.informedSize);
                continue;
            }
            uint256 ppm = s < honest ? cfg.honestPpm : cfg.anonPpm;
            if (r % 1e6 >= ppm) continue;
            uint128 size = cfg.sizeMin + uint128((r >> 64) % (uint256(cfg.sizeMax - cfg.sizeMin) + 1));
            list[n++] = Intent(uint8(s), ((r >> 200) & 1) == 1, size);
        }
        assembly {
            mstore(list, n)
        }
        for (uint256 i = n; i > 1; --i) {
            uint256 j = _rand("order", b, i) % i;
            (list[i - 1], list[j]) = (list[j], list[i - 1]);
        }
    }

    /// @dev zeroForOne sells `size` ntUSD (exact input); otherwise it buys `size` ntUSD (exact output).
    function _trade(uint256 p, Intent memory t, uint256 b) internal {
        SwapParams memory sp = SwapParams(
            t.zeroForOne,
            t.zeroForOne ? -int256(uint256(t.size)) : int256(uint256(t.size)),
            t.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
        );
        if (t.slot == cfg.honest + 1) {
            _swap(p, ANONYMOUS, anonTrader, sp, "", b);
            return;
        }
        uint8 flow = t.slot < cfg.honest ? HONEST : INFORMED;
        Id memory id = ids[p][t.slot];
        if (!_hooked(p)) {
            // No hook: no name. The informed agent trades only while the news is larger than the pool's fee,
            // the rule `nametag` applies to it once blocked (ADR-0007 addendum); 0.30% never stops it.
            if (flow == HONEST || uint256(cfg.jumpPpb) > uint256(_fixedFee(p)) * 1_000) _swap(p, flow, id.account, sp, "", b);
            else grades[p].informedSkipped++;
            return;
        }
        if (!hooks[p - 1].agentOf(id.node).blocked) {
            _swap(p, flow, id.account, sp, abi.encode(id.node), b);
        } else if (p == 2) {
            id = _rotate(t.slot);
            _swap(p, flow, id.account, sp, abi.encode(id.node), b);
        } else if (flow == HONEST || uint256(cfg.jumpPpb) > uint256(cfg.params.feeAnon) * 1_000) {
            _swap(p, flow, id.account, sp, "", b); // blocked: the same account trades with no name, at 1.00%
        } else {
            grades[p].informedSkipped++;
        }
    }

    /// @dev The pools with the Nametag hook: 1 (nametag) and 2 (nametag-rotate).
    function _hooked(uint256 p) internal pure returns (bool) {
        return p == 1 || p == 2;
    }

    /// @dev The fixed fee of a pool with no hook.
    function _fixedFee(uint256 p) internal pure returns (uint24) {
        return p == FLAT ? FLAT_FEE : STATIC_FEE;
    }

    /// @dev nametag-rotate only: a blocked agent comes back as a new name, account and agentId.
    function _rotate(uint256 slot) internal returns (Id memory id) {
        uint256 gen = grades[2].identities; // unique across slots
        id = Id({account: _fundNew(keccak256(abi.encode("nametag-sim/agent", slot, gen))), node: _node(slot, gen)});
        kindOf[id.node] = slot < cfg.honest ? 1 : 2;
        hooks[1].enrollForTest(id.node, id.account, ++nextAgentId);
        grades[2].identities++;
        ids[2][slot] = id;
    }

    /// @dev Swaps as `account` (tx.origin too, so the hook binds it) and books the LP's side of the swap.
    function _swap(uint256 p, uint8 flow, address account, SwapParams memory sp, bytes memory hookData, uint256 b)
        internal
    {
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(poolIds[p]);
        vm.prank(account, account);
        BalanceDelta d = swapRouter.swap(keys[p], sp, PoolSwapTest.TestSettings(false, false), hookData);
        (uint256 h0, uint256 h1) = manager.getFeeGrowthGlobals(poolIds[p]);
        _book(p, flow, d, h0 - g0, h1 - g1, fair[b + cfg.horizon]);
    }

    /// @dev The LP's side: what the pool received (negative: paid out) and its fee, both valued in ntUSD at
    ///      the fair price `horizon` blocks after the swap.
    function _book(uint256 p, uint8 flow, BalanceDelta d, uint256 growth0, uint256 growth1, uint256 mark) internal {
        int256 in0 = -int256(d.amount0());
        int256 in1 = -int256(d.amount1());
        int256 fee = int256(FullMath.mulDiv(growth0, liquidity, Q128))
            + _toUsd(int256(FullMath.mulDiv(growth1, liquidity, Q128)), mark);
        int256 net = in0 + _toUsd(in1, mark);

        Tally storage t = tallies[p][flow];
        t.trades++;
        t.volume0 += uint256(in0 < 0 ? -in0 : in0);
        t.fees += fee;
        t.net += net;
        cumNet[p] += net;
        lpSum[p][0] += in0;
        lpSum[p][1] += in1;
    }

    /// @dev A token1 amount in ntUSD base units at `priceX96` (token1 per token0, X96), rounded toward zero.
    function _toUsd(int256 amount1, uint256 priceX96) internal pure returns (int256) {
        uint256 m = FullMath.mulDiv(uint256(amount1 < 0 ? -amount1 : amount1), Q96, priceX96);
        return amount1 < 0 ? -int256(m) : int256(m);
    }

    function _readLogs(Vm.Log[] memory logs) internal {
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory l = logs[i];
            bytes32 topic = l.topics.length > 0 ? l.topics[0] : bytes32(0);
            if (l.emitter == address(manager)) {
                if (topic == SWAP) {
                    for (uint256 q; q < POOLS; ++q) {
                        if (_hooked(q) || l.topics[1] != PoolId.unwrap(poolIds[q])) continue;
                        (,,,,, uint24 fee) = abi.decode(l.data, (int128, int128, uint160, uint128, int24, uint24));
                        if (fee != _fixedFee(q)) offFee[q]++;
                    }
                }
                continue;
            }
            uint256 p = l.emitter == address(hooks[0]) ? 1 : l.emitter == address(hooks[1]) ? 2 : 0;
            if (p == 0) continue;
            Grades storage g = grades[p];
            if (topic == EXPIRED) {
                g.expired++;
                continue;
            }
            uint8 kind = l.topics.length > 1 ? kindOf[l.topics[1]] : 0;
            if (topic == GRADED) {
                (bool toxic,,,) = abi.decode(l.data, (bool, int32, uint32, uint128));
                if (kind == 1) {
                    g.honestGraded++;
                    if (toxic) g.honestToxic++;
                } else if (kind == 2) {
                    g.informedGraded++;
                    if (toxic) g.informedToxic++;
                }
            } else if (topic == BLOCKED) {
                if (kind == 1) g.honestBlocked++;
                else if (kind == 2) g.informedBlocked++;
            } else if (topic == PRICED && kind == 1) {
                (uint8 tier,,) = abi.decode(l.data, (uint8, uint24, uint128));
                g.honestNamedTrades++;
                if (tier == TRUSTED) g.honestTrusted++;
            }
        }
    }

    function _rand(bytes32 tag, uint256 b, uint256 i) internal view returns (uint256) {
        return uint256(keccak256(abi.encode(cfg.seed, tag, b, i)));
    }

    // ------------------------------------------------------------------ results

    function totalBlocks() external view returns (uint256) {
        return uint256(cfg.blocks) + cfg.tail;
    }

    function tally(uint256 p, uint256 flow) external view returns (Tally memory) {
        return tallies[p][flow];
    }

    function gradesOf(uint256 p) external view returns (Grades memory) {
        return grades[p];
    }

    /// @notice Swaps in a pool with no hook (static, flat) charged anything but that pool's fixed fee.
    function offFeeSwaps() external view returns (uint32) {
        return offFee[0] + offFee[FLAT];
    }

    function newsCount() external view returns (uint256 n) {
        for (uint256 b = 1; b <= cfg.blocks; ++b) {
            if (news[b] != 0) n++;
        }
    }

    /// @notice Token conservation for pool `p`: what the pool received over every swap, against the LP's
    ///         position now (its amounts at the current price plus its fees) minus what the LP paid in.
    ///         They differ only by v4's rounding.
    function conservation(uint256 p) external view returns (int256[2] memory swaps, int256[2] memory position) {
        swaps = lpSum[p];
        (uint160 sqrtP,,,) = manager.getSlot0(poolIds[p]);
        uint160 sqrtLower = TickMath.getSqrtPriceAtTick(TickMath.minUsableTick(TICK_SPACING));
        uint160 sqrtUpper = TickMath.getSqrtPriceAtTick(TickMath.maxUsableTick(TICK_SPACING));
        uint256 a0 = SqrtPriceMath.getAmount0Delta(sqrtP, sqrtUpper, liquidity, false);
        uint256 a1 = SqrtPriceMath.getAmount1Delta(sqrtLower, sqrtP, liquidity, false);
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(poolIds[p]);
        position[0] = int256(a0 + FullMath.mulDiv(g0, liquidity, Q128)) - deposit[p][0];
        position[1] = int256(a1 + FullMath.mulDiv(g1, liquidity, Q128)) - deposit[p][1];
    }

    /// @notice One JSON object for this run: its settings, the live parameters it used, and per pool the
    ///         tallies by flow, the grades and the cumulative LP-net series. Amounts are strings of ntUSD base
    ///         units (6 decimals).
    function json() external view returns (string memory) {
        string memory pools;
        for (uint256 p; p < POOLS; ++p) {
            pools = string.concat(pools, p == 0 ? "" : ",", _poolJson(p));
        }
        return string.concat(
            '{"seed":',
            vm.toString(cfg.seed),
            ',"config":',
            _configJson(),
            ',"params":',
            _paramsJson(),
            ',"liquidity":"',
            vm.toString(uint256(liquidity)),
            '","news":',
            vm.toString(this.newsCount()),
            ',"pools":[',
            pools,
            "]}"
        );
    }

    function _configJson() internal view returns (string memory) {
        string memory a = string.concat(
            '{"blocks":',
            vm.toString(uint256(cfg.blocks)),
            ',"tail":',
            vm.toString(uint256(cfg.tail)),
            ',"horizon":',
            vm.toString(uint256(cfg.horizon)),
            ',"diffusionPpb":',
            vm.toString(uint256(cfg.diffusionPpb)),
            ',"newsPpm":',
            vm.toString(uint256(cfg.newsPpm)),
            ',"jumpPpb":',
            vm.toString(uint256(cfg.jumpPpb))
        );
        return string.concat(
            a,
            ',"honest":',
            vm.toString(uint256(cfg.honest)),
            ',"honestPpm":',
            vm.toString(uint256(cfg.honestPpm)),
            ',"anonPpm":',
            vm.toString(uint256(cfg.anonPpm)),
            ',"sizeMin":"',
            vm.toString(uint256(cfg.sizeMin)),
            '","sizeMax":"',
            vm.toString(uint256(cfg.sizeMax)),
            '","informedSize":"',
            vm.toString(uint256(cfg.informedSize)),
            '","seriesEvery":',
            vm.toString(uint256(cfg.seriesEvery)),
            ',"sqrtPriceX96":"',
            vm.toString(uint256(cfg.sqrtPriceX96)),
            '"}'
        );
    }

    /// @dev Read back from the deployed hook instance, so the file shows what the hook actually ran with.
    function _paramsJson() internal view returns (string memory) {
        NametagHook.Params memory q = hooks[0].params();
        string memory a = string.concat(
            '{"feeAnon":',
            vm.toString(uint256(q.feeAnon)),
            ',"feeBase":',
            vm.toString(uint256(q.feeBase)),
            ',"feeTrusted":',
            vm.toString(uint256(q.feeTrusted)),
            ',"W":',
            vm.toString(uint256(q.W)),
            ',"thetaBps":',
            vm.toString(uint256(q.thetaBps)),
            ',"K":',
            vm.toString(uint256(q.K)),
            ',"M":',
            vm.toString(uint256(q.M)),
            ',"GOOD":',
            vm.toString(int256(q.GOOD))
        );
        return string.concat(
            a,
            ',"FLOOR":',
            vm.toString(int256(q.FLOOR)),
            ',"REWARD":',
            vm.toString(int256(q.REWARD)),
            ',"PENALTY":',
            vm.toString(int256(q.PENALTY)),
            ',"scoreMax":',
            vm.toString(int256(q.scoreMax)),
            ',"C":',
            vm.toString(uint256(q.C)),
            ',"R":',
            vm.toString(uint256(q.R)),
            ',"minAmount0":"',
            vm.toString(uint256(q.minAmount0)),
            '"}'
        );
    }

    function _poolJson(uint256 p) internal view returns (string memory) {
        string[4] memory names = ["static", "nametag", "nametag-rotate", "flat-1pct"];
        string[4] memory flows = ["honest", "informed", "anonymous", "arbitrageur"];
        string memory f;
        for (uint256 k; k < FLOWS; ++k) {
            Tally memory t = tallies[p][k];
            f = string.concat(
                f,
                k == 0 ? "" : ",",
                '"',
                flows[k],
                '":{"trades":',
                vm.toString(uint256(t.trades)),
                ',"volume0":"',
                vm.toString(t.volume0),
                '","fees":"',
                vm.toString(t.fees),
                '","net":"',
                vm.toString(t.net),
                '"}'
            );
        }
        string memory s;
        int256[] memory pts = series[p];
        for (uint256 i; i < pts.length; ++i) {
            s = string.concat(s, i == 0 ? '"' : ',"', vm.toString(pts[i]), '"');
        }
        return string.concat(
            '{"name":"', names[p], '","flows":{', f, '},"grades":', _gradesJson(p), ',"series":[', s, "]}"
        );
    }

    function _gradesJson(uint256 p) internal view returns (string memory) {
        Grades memory g = grades[p];
        string memory a = string.concat(
            '{"honestGraded":',
            vm.toString(uint256(g.honestGraded)),
            ',"honestToxic":',
            vm.toString(uint256(g.honestToxic)),
            ',"informedGraded":',
            vm.toString(uint256(g.informedGraded)),
            ',"informedToxic":',
            vm.toString(uint256(g.informedToxic)),
            ',"honestBlocked":',
            vm.toString(uint256(g.honestBlocked)),
            ',"informedBlocked":',
            vm.toString(uint256(g.informedBlocked))
        );
        return string.concat(
            a,
            ',"honestNamedTrades":',
            vm.toString(uint256(g.honestNamedTrades)),
            ',"honestTrusted":',
            vm.toString(uint256(g.honestTrusted)),
            ',"identities":',
            vm.toString(uint256(g.identities)),
            ',"expired":',
            vm.toString(uint256(g.expired)),
            ',"informedSkipped":',
            vm.toString(uint256(g.informedSkipped)),
            ',"offFee":',
            vm.toString(uint256(_hooked(p) ? 0 : offFee[p])),
            "}"
        );
    }
}
