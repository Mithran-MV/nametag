// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {BaseHook} from "@openzeppelin/uniswap-hooks/src/base/BaseHook.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";

/// @title NametagHook
/// @notice A Uniswap v4 hook that prices every swap by who is swapping (SPEC.md sections 1 to 4).
///         The swapper's enrolled agent identity and its record, graded by this pool from markouts,
///         set the LP fee. Unknown flow pays the most, clean agents the least, blocked agents are refused.
///         Bound to one pool. No owner, no setters: every parameter is immutable.
contract NametagHook is BaseHook {
    using StateLibrary for IPoolManager;

    // ------------------------------------------------------------------ types

    enum Tier {
        ANON,
        PROBATION,
        VERIFIED,
        TRUSTED,
        BLOCKED
    }

    /// @notice Immutable parameters (SPEC section 4, "Starting parameters"). Fees in hundredths of a bip.
    struct Params {
        uint24 feeAnon;
        uint24 feeBase;
        uint24 feeTrusted;
        uint32 W; // grading window, in blocks
        uint16 thetaBps; // markout threshold, basis points
        uint8 K; // trades graded per swap
        uint32 M; // grades needed to leave PROBATION
        int32 GOOD; // score needed for TRUSTED
        int32 FLOOR; // score at or below which an agent is blocked
        int32 REWARD;
        int32 PENALTY;
        int32 scoreMax;
        uint32 C; // allowance ratio: benign volume / C earned, C x toxic volume clawed back
        uint32 R; // snapshot ring buffer size
    }

    /// @dev Index i in `_agents`; `nodeToIdx[node] = i + 1`.
    struct Agent {
        bytes32 node;
        address account; // what the ENS name resolved to at enroll time
        bool enrolled;
        int32 score; // clamped to [FLOOR, scoreMax]
        uint32 graded; // trades graded so far
        uint256 agentId; // ERC-8004 identity
        uint128 allowance0; // TRUSTED allowance, token0 base units
        uint128 pending0; // token0 amount of this agent's trades still queued
        bytes dnsName; // for refresh() (module 2)
    }

    /// @notice A block-open price. One slot.
    struct Snap {
        uint64 blockNumber;
        uint160 sqrtPriceX96;
    }

    /// @notice Read-only view of an agent.
    struct AgentInfo {
        address account;
        uint256 agentId;
        bool enrolled;
        bool blocked;
        int32 score;
        uint32 graded;
        uint128 allowance0;
        uint128 pending0;
    }

    // ------------------------------------------------------------------ errors and events

    error AgentBlocked(bytes32 node);
    error WrongPool();
    error Locked();
    error PreviouslyBlocked();
    error NameNotResolved();
    error InvalidParams();

    event Enrolled(bytes32 indexed node, address indexed account, uint256 agentId);
    event Unenrolled(bytes32 indexed node);

    // ------------------------------------------------------------------ immutables

    Currency public immutable currency0;
    Currency public immutable currency1;
    int24 public immutable tickSpacing;
    /// @notice The one pool this hook serves: (currency0, currency1, DYNAMIC_FEE_FLAG, tickSpacing, this).
    PoolId public immutable poolId;

    uint24 internal immutable feeAnon;
    uint24 internal immutable feeBase;
    uint24 internal immutable feeTrusted;
    uint256 internal immutable W;
    uint256 internal immutable thetaBps;
    uint256 internal immutable K;
    uint256 internal immutable M;
    int256 internal immutable GOOD;
    int256 internal immutable FLOOR;
    int256 internal immutable REWARD;
    int256 internal immutable PENALTY;
    int256 internal immutable scoreMax;
    uint256 internal immutable C;
    uint256 internal immutable R;

    // ------------------------------------------------------------------ storage

    /// @notice Routers whose `msgSender()` names the swapper. Set once in the constructor; no setter.
    mapping(address router => bool) public isRouter;
    /// @notice True once the bound pool is initialised; no second pool can use this hook.
    bool public poolInitialized;

    Agent[] internal _agents;
    mapping(bytes32 node => uint256 idxPlusOne) public nodeToIdx;
    mapping(address account => bytes32 node) public nodeOf;
    // Never cleared.
    mapping(bytes32 node => bool) public blockedNode;
    mapping(address account => bool) public blockedAccount;
    mapping(uint256 agentId => bool) public blockedAgentId;

    /// @dev Ring buffer of block-open prices: snapshot i lives at `_snaps[i % R]`.
    mapping(uint256 slot => Snap) internal _snaps;
    /// @notice Number of snapshots ever recorded.
    uint256 public snapCount;

    // ------------------------------------------------------------------ constructor

    constructor(
        IPoolManager manager,
        Currency currency0_,
        Currency currency1_,
        int24 tickSpacing_,
        address[] memory routers,
        Params memory p
    ) BaseHook(manager) {
        if (!(currency0_ < currency1_)) revert InvalidParams();
        _validate(p);

        currency0 = currency0_;
        currency1 = currency1_;
        tickSpacing = tickSpacing_;
        poolId = PoolKey({
            currency0: currency0_,
            currency1: currency1_,
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: tickSpacing_,
            hooks: IHooks(address(this))
        }).toId();

        feeAnon = p.feeAnon;
        feeBase = p.feeBase;
        feeTrusted = p.feeTrusted;
        W = p.W;
        thetaBps = p.thetaBps;
        K = p.K;
        M = p.M;
        GOOD = p.GOOD;
        FLOOR = p.FLOOR;
        REWARD = p.REWARD;
        PENALTY = p.PENALTY;
        scoreMax = p.scoreMax;
        C = p.C;
        R = p.R;

        for (uint256 i; i < routers.length; ++i) {
            if (routers[i] == address(0)) revert InvalidParams();
            isRouter[routers[i]] = true;
        }
    }

    function _validate(Params memory p) private pure {
        uint24 maxFee = LPFeeLibrary.MAX_LP_FEE;
        if (p.feeAnon > maxFee || p.feeBase > maxFee || p.feeTrusted > maxFee) revert InvalidParams();
        // Grading scans at most W + 1 snapshots per trade and K trades per swap: keep both small.
        if (p.W == 0 || p.W > 256 || p.K == 0 || p.K > 16) revert InvalidParams();
        // A trade's own snapshot, W window snapshots and the closing one must fit in the ring buffer.
        if (uint256(p.R) < uint256(p.W) + 2) revert InvalidParams();
        if (p.thetaBps >= 10_000 || p.C == 0) revert InvalidParams();
        if (p.FLOOR >= 0 || p.REWARD <= 0 || p.PENALTY <= 0) revert InvalidParams();
        if (p.GOOD > p.scoreMax || p.scoreMax <= 0) revert InvalidParams();
    }

    // ------------------------------------------------------------------ hook permissions

    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: true,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: true,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // ------------------------------------------------------------------ pool binding

    function _beforeInitialize(address, PoolKey calldata key, uint160) internal override returns (bytes4) {
        if (
            poolInitialized || !(key.currency0 == currency0) || !(key.currency1 == currency1)
                || key.tickSpacing != tickSpacing || key.fee != LPFeeLibrary.DYNAMIC_FEE_FLAG
        ) revert WrongPool();
        poolInitialized = true;
        return IHooks.beforeInitialize.selector;
    }

    // ------------------------------------------------------------------ swap callbacks

    function _beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata)
        internal
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        _snapshot();
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, feeAnon | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function _afterSwap(address, PoolKey calldata, SwapParams calldata, BalanceDelta, bytes calldata)
        internal
        override
        returns (bytes4, int128)
    {
        return (IHooks.afterSwap.selector, 0);
    }

    // ------------------------------------------------------------------ snapshots

    /// @notice Records the current block's open price if nothing has touched the pool in this block yet.
    ///         Permissionless; the keeper calls it each block so grading windows close without trades.
    function checkpoint() external {
        _snapshot();
    }

    /// @dev Returns this block's open price, recording it first if this is the block's first touch.
    ///      Runs before any price-moving step of the swap, so the recorded price is the block's open.
    ///      Returns 0 (and records nothing) before the pool is initialised.
    function _snapshot() internal returns (uint160) {
        uint256 n = snapCount;
        if (n != 0) {
            Snap memory last = _snaps[(n - 1) % R];
            if (last.blockNumber == block.number) return last.sqrtPriceX96;
        }
        (uint160 sqrtPriceX96,,,) = poolManager.getSlot0(poolId);
        if (sqrtPriceX96 == 0) return 0;
        _snaps[n % R] = Snap({blockNumber: uint64(block.number), sqrtPriceX96: sqrtPriceX96});
        snapCount = n + 1;
        return sqrtPriceX96;
    }

    // ------------------------------------------------------------------ enrollment bookkeeping

    /// @dev Records `node` as enrolled to `account` and `agentId`. The public `enroll` (module 2) runs the
    ///      ENS and ERC-8004 checks first. Re-enrolling the same identity keeps its record; a different
    ///      account or agentId for the node starts a new record. One node per account.
    function _enroll(bytes32 node, address account, uint256 agentId, bytes memory dnsName) internal {
        if (node == bytes32(0) || account == address(0)) revert NameNotResolved();
        if (blockedNode[node] || blockedAccount[account] || blockedAgentId[agentId]) revert PreviouslyBlocked();

        bytes32 prev = nodeOf[account];
        if (prev != bytes32(0) && prev != node) _unenroll(prev);

        uint256 idx = nodeToIdx[node];
        if (idx != 0) {
            Agent storage a = _agents[idx - 1];
            if (a.account == account && a.agentId == agentId) {
                a.enrolled = true;
                a.dnsName = dnsName;
                nodeOf[account] = node;
                emit Enrolled(node, account, agentId);
                return;
            }
            _unenroll(node);
        }

        Agent storage fresh = _agents.push();
        fresh.node = node;
        fresh.account = account;
        fresh.agentId = agentId;
        fresh.enrolled = true;
        fresh.dnsName = dnsName;
        nodeToIdx[node] = _agents.length;
        nodeOf[account] = node;
        emit Enrolled(node, account, agentId);
    }

    /// @dev Clears the node's enrollment. Its record and any blocks stay.
    function _unenroll(bytes32 node) internal {
        uint256 idx = nodeToIdx[node];
        if (idx == 0) return;
        Agent storage a = _agents[idx - 1];
        if (!a.enrolled) return;
        a.enrolled = false;
        if (nodeOf[a.account] == node) delete nodeOf[a.account];
        emit Unenrolled(node);
    }

    // ------------------------------------------------------------------ views

    function params() external view returns (Params memory p) {
        p = Params({
            feeAnon: feeAnon,
            feeBase: feeBase,
            feeTrusted: feeTrusted,
            W: uint32(W),
            thetaBps: uint16(thetaBps),
            K: uint8(K),
            M: uint32(M),
            GOOD: int32(GOOD),
            FLOOR: int32(FLOOR),
            REWARD: int32(REWARD),
            PENALTY: int32(PENALTY),
            scoreMax: int32(scoreMax),
            C: uint32(C),
            R: uint32(R)
        });
    }

    function agentOf(bytes32 node) public view returns (AgentInfo memory info) {
        uint256 idx = nodeToIdx[node];
        if (idx == 0) return info;
        Agent storage a = _agents[idx - 1];
        info = AgentInfo({
            account: a.account,
            agentId: a.agentId,
            enrolled: a.enrolled,
            blocked: _isBlocked(a),
            score: a.score,
            graded: a.graded,
            allowance0: a.allowance0,
            pending0: a.pending0
        });
    }

    /// @notice Snapshot `i` (0-based). Empty if not recorded yet or already overwritten in the ring buffer.
    function snapshotAt(uint256 i) external view returns (Snap memory s) {
        uint256 n = snapCount;
        if (i >= n || n - i > R) return s;
        return _snaps[i % R];
    }

    function _isBlocked(Agent storage a) internal view returns (bool) {
        return blockedNode[a.node] || blockedAccount[a.account] || blockedAgentId[a.agentId];
    }
}
