// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {BaseHook} from "@openzeppelin/uniswap-hooks/src/base/BaseHook.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IMsgSender} from "v4-periphery/src/interfaces/IMsgSender.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {DnsName} from "./libraries/DnsName.sol";
import {IUniversalResolver} from "./interfaces/IUniversalResolver.sol";
import {IERC8004Identity} from "./interfaces/IERC8004Identity.sol";

/// @notice The refusal error. It lives here because Solidity forbids an error and an event with the same
///         name in one contract, and SPEC.md names both `AgentBlocked`. Selector: `AgentBlocked(bytes32)`.
library NametagErrors {
    error AgentBlocked(bytes32 node);
}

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
        uint128 minAmount0; // smallest trade (token0 base units) that is graded or priced TRUSTED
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

    /// @dev A queued agent trade. One slot (29 bytes). Its token1 amount lives in `_queueAmount1`.
    ///      `snapIdx` is the index of the snapshot of the trade's own block; the grading window starts after it.
    struct Pending {
        uint32 agentIdx;
        bool zeroForOne;
        uint64 snapIdx;
        uint128 amount0;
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

    error WrongPool();
    error Locked();
    error PreviouslyBlocked();
    /// @notice A record sharing the new record's node, account or agentId still has trades queued.
    error TradesPending();
    /// @notice The name is malformed, needs CCIP-Read, or does not resolve on chain to the account.
    error NameNotResolved();
    /// @notice The name has no ENSIP-25 record `agent-registration[<registry>][<agentId>]`.
    error RegistryLinkMissing();
    /// @notice The account does not own the agentId in the ERC-8004 Identity Registry.
    error AgentNotOwned();
    /// @notice The agentId's ERC-8004 metadata `ens` is not this name.
    error BackLinkMissing();
    /// @notice Only the account itself can move off the node it is enrolled under.
    error NotTheAccount();
    /// @notice `refresh` was called with less than `REFRESH_MIN_GAS` left; retry with more gas.
    error OutOfGas();
    error InvalidParams();

    event Enrolled(bytes32 indexed node, address indexed account, uint256 agentId);
    event Unenrolled(bytes32 indexed node);
    /// @notice `node == 0` means the swap was priced anonymously.
    event SwapPriced(bytes32 indexed node, uint8 tier, uint24 fee, uint128 amount0);
    event Graded(bytes32 indexed node, bool toxic, int32 score, uint32 graded, uint128 allowance);
    event GradeExpired(bytes32 indexed node);
    event AgentBlocked(bytes32 indexed node);

    // ------------------------------------------------------------------ immutables

    Currency public immutable currency0;
    Currency public immutable currency1;
    int24 public immutable tickSpacing;
    /// @notice The one pool this hook serves: (currency0, currency1, DYNAMIC_FEE_FLAG, tickSpacing, this).
    PoolId public immutable poolId;

    /// @notice The ENS Universal Resolver `enroll` and `refresh` read names through.
    IUniversalResolver public immutable ensResolver;
    /// @notice The ERC-8004 Identity Registry.
    IERC8004Identity public immutable identityRegistry;
    /// @notice ERC-7930 address of `identityRegistry`, as used in the ENSIP-25 record key.
    bytes public registryInterop;
    /// @dev "agent-registration[0x<registryInterop>][", the fixed start of the ENSIP-25 key.
    string internal _registrationKeyPrefix;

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
    uint256 internal immutable minAmount0;

    // ------------------------------------------------------------------ storage

    /// @notice Routers whose `msgSender()` names the swapper. Set once in the constructor; no setter.
    mapping(address router => bool) public isRouter;
    /// @notice True once the bound pool is initialised; no second pool can use this hook.
    bool public poolInitialized;

    Agent[] internal _agents;
    mapping(bytes32 node => uint256 idxPlusOne) public nodeToIdx;
    mapping(address account => bytes32 node) public nodeOf;
    /// @dev The latest record each account and each agentId was enrolled under (index + 1). With
    ///      `nodeToIdx`, these are the records a new enrolment inherits a negative score from.
    mapping(address account => uint256 idxPlusOne) internal _lastIdxOfAccount;
    mapping(uint256 agentId => uint256 idxPlusOne) internal _lastIdxOfAgentId;
    // Never cleared.
    mapping(bytes32 node => bool) public blockedNode;
    mapping(address account => bool) public blockedAccount;
    mapping(uint256 agentId => bool) public blockedAgentId;

    /// @dev Ring buffer of block-open prices: snapshot i lives at `_snaps[i % R]`.
    mapping(uint256 slot => Snap) internal _snaps;
    /// @notice Number of snapshots ever recorded.
    uint256 public snapCount;

    /// @dev FIFO of agent trades waiting for their window to close: entries [head, tail).
    mapping(uint256 i => Pending) internal _queue;
    mapping(uint256 i => uint128) internal _queueAmount1;
    uint256 public head;
    uint256 public tail;

    /// @dev Held from beforeSwap to afterSwap, and by `grade` and `checkpoint` while they run.
    bool private transient _locked;
    // Swap context, passed from beforeSwap to afterSwap of the same swap.
    uint256 private transient _ctxAgent; // agent index + 1, or 0 when the swap is priced ANON
    uint8 private transient _ctxTier;
    uint24 private transient _ctxFee;

    // ------------------------------------------------------------------ constructor

    constructor(
        IPoolManager manager,
        Currency currency0_,
        Currency currency1_,
        int24 tickSpacing_,
        IUniversalResolver ensResolver_,
        IERC8004Identity identityRegistry_,
        bytes memory registryInterop_,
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
        minAmount0 = p.minAmount0;

        ensResolver = ensResolver_;
        identityRegistry = identityRegistry_;
        registryInterop = registryInterop_;
        _registrationKeyPrefix = string.concat("agent-registration[", _hex(registryInterop_), "][");

        for (uint256 i; i < routers.length; ++i) {
            if (routers[i] == address(0)) revert InvalidParams();
            isRouter[routers[i]] = true;
        }
    }

    function _validate(Params memory p) private pure {
        // A 100% fee breaks exact-output swaps in v4. Better standing never pays more.
        if (p.feeAnon >= LPFeeLibrary.MAX_LP_FEE) revert InvalidParams();
        if (p.feeTrusted > p.feeBase || p.feeBase > p.feeAnon) revert InvalidParams();
        // Grading scans at most W + 1 snapshots per trade and K trades per swap: keep both small.
        if (p.W == 0 || p.W > 256 || p.K == 0 || p.K > 16) revert InvalidParams();
        // A trade's own snapshot, W window snapshots and the closing one must fit in the ring buffer.
        if (uint256(p.R) < uint256(p.W) + 2) revert InvalidParams();
        if (p.thetaBps >= 10_000 || p.C == 0 || p.minAmount0 == 0) revert InvalidParams();
        if (p.FLOOR >= 0 || p.REWARD <= 0 || p.PENALTY <= 0) revert InvalidParams();
        if (p.GOOD > p.scoreMax || p.scoreMax <= 0 || p.GOOD <= p.FLOOR) revert InvalidParams();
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

    function _beforeSwap(address sender, PoolKey calldata, SwapParams calldata swapParams, bytes calldata hookData)
        internal
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        _lock();
        uint160 openSqrtPriceX96 = _snapshot();

        uint256 idx = _identify(hookData, sender);
        // Refuse before grading: a blocked identity never trades as itself.
        if (idx != 0 && _isBlocked(_agents[idx - 1])) revert NametagErrors.AgentBlocked(_agents[idx - 1].node);

        _grade(K);

        // If this swap's own grading just blocked the swapper, price it ANON instead of reverting,
        // so the block is not undone by the revert. It is not queued either.
        if (idx != 0 && _isBlocked(_agents[idx - 1])) idx = 0;
        Tier tier = Tier.ANON;
        if (idx != 0) tier = _tierFor(_agents[idx - 1], _estimateAmount0(swapParams, openSqrtPriceX96));
        if (tier == Tier.ANON) idx = 0; // a trade too small to grade is priced, logged and kept as anonymous
        uint24 fee = _feeOf(tier);

        _ctxAgent = idx;
        _ctxTier = uint8(tier);
        _ctxFee = fee;
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function _afterSwap(address, PoolKey calldata, SwapParams calldata swapParams, BalanceDelta delta, bytes calldata)
        internal
        override
        returns (bytes4, int128)
    {
        uint256 idx = _ctxAgent;
        uint128 amount0 = _abs(delta.amount0());
        uint128 amount1 = _abs(delta.amount1());
        emit SwapPriced(idx == 0 ? bytes32(0) : _agents[idx - 1].node, _ctxTier, _ctxFee, amount0);

        // Trades below minAmount0 are priced but never graded: rounding gives them an execution price
        // far from the pool's, so they would always grade benign and could farm the score.
        if (idx != 0 && amount0 >= minAmount0 && amount1 != 0) {
            uint256 t = tail;
            _queue[t] = Pending({
                agentIdx: uint32(idx - 1),
                zeroForOne: swapParams.zeroForOne,
                snapIdx: uint64(snapCount - 1),
                amount0: amount0
            });
            _queueAmount1[t] = amount1;
            tail = t + 1;
            Agent storage a = _agents[idx - 1];
            a.pending0 = _addCapped(a.pending0, amount0);
        }
        _unlock();
        return (IHooks.afterSwap.selector, 0);
    }

    /// @dev Returns the agent index + 1 when the identity applies (SPEC section 4, "Who is swapping"),
    ///      else 0. A blocked record still applies after it is unenrolled, so its own account is refused
    ///      rather than priced ANON. The only external call is `msgSender()` on an immutable allowlisted
    ///      router, made only for a node that is enrolled or blocked.
    function _identify(bytes calldata hookData, address sender) internal view returns (uint256) {
        if (hookData.length < 32) return 0;
        bytes32 node = bytes32(hookData[:32]);
        uint256 idx = nodeToIdx[node];
        if (idx == 0) return 0;
        Agent storage a = _agents[idx - 1];
        if (!a.enrolled && !_isBlocked(a)) return 0;
        address submitter = isRouter[sender] ? IMsgSender(sender).msgSender() : tx.origin;
        return a.account == submitter ? idx : 0;
    }

    /// @dev A trade below minAmount0 is never graded, so it gets no identity discount: ANON. TRUSTED
    ///      needs M grades, score >= GOOD and room in the allowance for this trade on top of the agent's
    ///      trades still queued: pending0 + amount0 <= allowance0.
    function _tierFor(Agent storage a, uint256 amount0) internal view returns (Tier) {
        if (amount0 < minAmount0) return Tier.ANON;
        if (a.graded < M) return Tier.PROBATION;
        uint128 allowance = a.allowance0;
        if (a.score >= GOOD && amount0 <= allowance && a.pending0 <= allowance - amount0) {
            return Tier.TRUSTED;
        }
        return Tier.VERIFIED;
    }

    /// @dev The swap's token0 amount from `amountSpecified` (negative = exact input). Exact when token0
    ///      is the specified side; otherwise token1 converted at the block-open price, amount1 / P.
    ///      `afterSwap` queues the actual amount. Saturates instead of reverting.
    function _estimateAmount0(SwapParams calldata swapParams, uint160 sqrtPriceX96) internal pure returns (uint256) {
        int256 specified = swapParams.amountSpecified;
        bool exactIn = specified < 0;
        uint256 magnitude;
        if (!exactIn) magnitude = uint256(specified);
        else if (specified == type(int256).min) magnitude = 1 << 255;
        else magnitude = uint256(-specified);
        if (swapParams.zeroForOne == exactIn) return magnitude; // token0 in (exact in) or token0 out (exact out)
        if (sqrtPriceX96 == 0 || magnitude > type(uint128).max) return type(uint256).max;
        uint256 x = FullMath.mulDiv(magnitude, 1 << 96, sqrtPriceX96);
        if (x > type(uint128).max) return type(uint256).max;
        return FullMath.mulDiv(x, 1 << 96, sqrtPriceX96);
    }

    function _feeOf(Tier tier) internal view returns (uint24) {
        if (tier == Tier.TRUSTED) return feeTrusted;
        if (tier == Tier.PROBATION || tier == Tier.VERIFIED) return feeBase;
        return feeAnon;
    }

    // ------------------------------------------------------------------ grading

    /// @notice Grades up to `max` queued trades whose window has closed. Permissionless. It reads only
    ///         recorded block-open prices, so calling it at a chosen moment changes no outcome.
    function grade(uint256 max) external returns (uint256 done) {
        _lock();
        done = _grade(max);
        _unlock();
    }

    /// @dev FIFO: stops at the first entry whose window is still open (later entries are no older).
    ///      Never reverts: amounts are capped, the scan is bounded by W + 1 snapshots per entry.
    function _grade(uint256 max) internal returns (uint256 done) {
        uint256 h = head;
        uint256 t = tail;
        uint256 n = snapCount;
        while (done < max && h < t) {
            Pending memory e = _queue[h];
            Agent storage a = _agents[e.agentIdx];
            if (n - e.snapIdx > R) {
                // The trade's snapshot has been overwritten: its window can no longer be read. No score
                // change either way, but its volume is clawed back as if toxic, so letting trades expire
                // (for example by flooding the queue) never keeps a TRUSTED allowance.
                a.pending0 = _subFloor(a.pending0, e.amount0);
                a.allowance0 = _subFloor(a.allowance0, uint256(e.amount0) * C);
                emit GradeExpired(a.node);
            } else if (_isBlocked(a)) {
                // Already blocked: its record is final. Release the pending volume only.
                a.pending0 = _subFloor(a.pending0, e.amount0);
            } else {
                (bool closed, bool toxic) = _markout(e, _queueAmount1[h], n);
                if (!closed) break;
                _applyGrade(a, e.amount0, toxic);
            }
            delete _queue[h];
            delete _queueAmount1[h];
            unchecked {
                ++h;
                ++done;
            }
        }
        head = h;
    }

    /// @dev Window prices: every snapshot after the trade's own (blocks b+1 .. b+W) and the first one
    ///      after block b+W (the closing price). `closed` is false until that closing price exists.
    ///      Toxic if any window price P is beyond the execution price X = amount1 / amount0 by theta:
    ///      a sell (zeroForOne) when P < X (1 - theta), a buy when P > X (1 + theta). Prices in X96.
    function _markout(Pending memory e, uint256 amount1, uint256 n) internal view returns (bool closed, bool toxic) {
        uint256 s = e.snapIdx;
        uint256 end = uint256(_snaps[s % R].blockNumber) + W;
        uint256 factor = e.zeroForOne ? 10_000 - thetaBps : 10_000 + thetaBps;
        uint256 threshold = FullMath.mulDiv(amount1, factor << 96, uint256(e.amount0) * 10_000);
        for (uint256 j = s + 1; j < n; ++j) {
            Snap memory snap = _snaps[j % R];
            uint256 priceX96 = FullMath.mulDiv(snap.sqrtPriceX96, snap.sqrtPriceX96, 1 << 96);
            if (e.zeroForOne ? priceX96 < threshold : priceX96 > threshold) toxic = true;
            if (snap.blockNumber > end) return (true, toxic);
        }
        return (false, false);
    }

    /// @dev Toxic: score - PENALTY, allowance clawed back by C x amount0. Benign: score + REWARD,
    ///      allowance + amount0 / C. Score clamped to [FLOOR, scoreMax].
    function _applyGrade(Agent storage a, uint128 amount0, bool toxic) internal {
        int256 score = a.score;
        uint128 allowance = a.allowance0;
        if (toxic) {
            score -= PENALTY;
            allowance = _subFloor(allowance, uint256(amount0) * C);
        } else {
            score += REWARD;
            allowance = _addCapped(allowance, amount0 / C);
        }
        if (score < FLOOR) score = FLOOR;
        else if (score > scoreMax) score = scoreMax;
        uint32 graded = a.graded == type(uint32).max ? a.graded : a.graded + 1;

        a.score = int32(score);
        a.graded = graded;
        a.allowance0 = allowance;
        a.pending0 = _subFloor(a.pending0, amount0);
        emit Graded(a.node, toxic, int32(score), graded, allowance);
        if (score <= FLOOR) _block(a);
    }

    /// @dev Permanent: the node, the account and the ERC-8004 agentId are never cleared.
    function _block(Agent storage a) internal {
        blockedNode[a.node] = true;
        blockedAccount[a.account] = true;
        blockedAgentId[a.agentId] = true;
        emit AgentBlocked(a.node);
    }

    // ------------------------------------------------------------------ lock

    /// @dev Reverts before any write, so it also reverts cleanly inside a STATICCALL.
    function _lock() internal {
        if (_locked) revert Locked();
        _locked = true;
    }

    function _unlock() internal {
        _locked = false;
    }

    // ------------------------------------------------------------------ snapshots

    /// @notice Records the current block's open price if nothing has touched the pool in this block yet,
    ///         then grades up to K queued trades, like a swap does. Permissionless; the keeper calls it each
    ///         block, so windows close and trades are graded even when nobody trades.
    function checkpoint() external {
        _lock();
        _snapshot();
        _grade(K);
        _unlock();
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

    // ------------------------------------------------------------------ enrollment (SPEC section 3)

    /// @notice Enrolls `account` and `agentId` under the DNS-encoded ENS name, after checking on chain, in
    ///         order: no part is blocked; the name resolves to `account`; the name carries the ENSIP-25
    ///         record for `agentId`; `account` owns `agentId` in ERC-8004; and the agentId's `ens` metadata
    ///         is this name. Only the account itself can call it (`NotTheAccount`): otherwise a third party
    ///         could send the account an ERC-8004 entry naming the third party's own name and enroll it
    ///         there, then pass that name's bad score or block on to it. Idempotent. These are the hook's
    ///         only ENS and ERC-8004 calls; the lock keeps them out of swaps and keeps swaps and grading
    ///         out of them.
    function enroll(bytes calldata dnsName, address account, uint256 agentId) external returns (bytes32 node) {
        _lock();
        if (msg.sender != account) revert NotTheAccount();
        if (!DnsName.isValid(dnsName)) revert NameNotResolved();
        node = DnsName.namehash(dnsName);
        if (blockedNode[node] || blockedAccount[account] || blockedAgentId[agentId]) revert PreviouslyBlocked();
        bytes4 err = _identityError(dnsName, node, account, agentId);
        if (err != bytes4(0)) _revertWith(err);
        _enroll(node, account, agentId, dnsName); // checks the blocks again, after the external calls
        _unlock();
    }

    /// @notice The gas each ENS or ERC-8004 lookup is given, and no more. A real lookup costs about 70-90k.
    ///         The cap stops a resolver from burning the gas the rest of `refresh` needs; the four lookups
    ///         together can take at most 1.6M.
    uint256 public constant LOOKUP_GAS = 400_000;

    /// @notice The least gas `refresh` must have left when it starts: enough for four full lookups and the
    ///         unenrolment after them. Anyone can call `refresh`, and it counts any failed lookup as a
    ///         failed check, so with this minimum every lookup gets exactly `LOOKUP_GAS`, whatever gas the
    ///         caller sends, and the outcome cannot depend on the caller.
    uint256 public constant REFRESH_MIN_GAS = 2_000_000;

    /// @notice The most bytes of a lookup's answer the hook copies. An honest answer is a few hundred
    ///         bytes. A longer one fails the check, so no resolver can run the hook out of gas with it.
    uint256 public constant MAX_ANSWER = 1024;

    /// @notice Re-runs the name, ENSIP-25, ownership and back-link checks with the stored name and
    ///         unenrolls the node if any fails. Permissionless. Blocks and the record are untouched.
    function refresh(bytes32 node) external {
        _lock();
        if (gasleft() < REFRESH_MIN_GAS) revert OutOfGas();
        uint256 idx = nodeToIdx[node];
        if (idx != 0) {
            Agent storage a = _agents[idx - 1];
            if (a.enrolled && _identityError(a.dnsName, node, a.account, a.agentId) != bytes4(0)) _unenroll(node);
        }
        _unlock();
    }

    /// @dev Checks 2 to 5 of `enroll`. Returns the selector of the first failing check's error, or 0.
    function _identityError(bytes memory dnsName, bytes32 node, address account, uint256 agentId)
        internal
        view
        returns (bytes4)
    {
        if (!_resolvesTo(dnsName, node, account)) return NameNotResolved.selector;
        if (!_hasRegistrationRecord(dnsName, node, agentId)) return RegistryLinkMissing.selector;
        if (!_owns(account, agentId)) return AgentNotOwned.selector;
        if (!_linksBack(dnsName, agentId)) return BackLinkMissing.selector;
        return bytes4(0);
    }

    function _resolvesTo(bytes memory dnsName, bytes32 node, address account) internal view returns (bool) {
        (bool ok, bytes memory r) = _resolve(dnsName, abi.encodeWithSignature("addr(bytes32)", node));
        return ok && _isAddress(r, account);
    }

    function _hasRegistrationRecord(bytes memory dnsName, bytes32 node, uint256 agentId) internal view returns (bool) {
        string memory key = string.concat(_registrationKeyPrefix, Strings.toString(agentId), "]");
        (bool ok, bytes memory r) = _resolve(dnsName, abi.encodeWithSignature("text(bytes32,string)", node, key));
        if (!ok) return false;
        (bool isString, bytes memory value) = _dynamic(r);
        return isString && value.length != 0;
    }

    function _owns(address account, uint256 agentId) internal view returns (bool) {
        (bool ok, bytes memory r) =
            _staticcall(address(identityRegistry), abi.encodeCall(IERC8004Identity.ownerOf, (agentId)));
        return ok && _isAddress(r, account);
    }

    function _linksBack(bytes memory dnsName, uint256 agentId) internal view returns (bool) {
        (bool ok, bytes memory r) =
            _staticcall(address(identityRegistry), abi.encodeCall(IERC8004Identity.getMetadata, (agentId, "ens")));
        if (!ok) return false;
        (bool isBytes, bytes memory v) = _dynamic(r);
        return isBytes && keccak256(v) == keccak256(bytes(DnsName.toDotted(dnsName)));
    }

    /// @dev Asks the Universal Resolver and returns the `result` bytes of its `(bytes result, address)`
    ///      answer.
    function _resolve(bytes memory dnsName, bytes memory data) internal view returns (bool, bytes memory) {
        (bool ok, bytes memory r) =
            _staticcall(address(ensResolver), abi.encodeCall(IUniversalResolver.resolve, (dnsName, data)));
        if (!ok) return (false, r);
        return _dynamic(r);
    }

    /// @dev A static call given at most `LOOKUP_GAS`, that copies at most `MAX_ANSWER` bytes of the
    ///      answer, so neither a gas-burning callee nor a huge return value or revert reason can run the
    ///      hook out of gas. A failed call, or an answer longer than that, is a failed check, never a revert.
    function _staticcall(address target, bytes memory data) internal view returns (bool ok, bytes memory ret) {
        uint256 cap = LOOKUP_GAS;
        uint256 size;
        assembly ("memory-safe") {
            let g := gas()
            if gt(g, cap) { g := cap }
            ok := staticcall(g, target, add(data, 32), mload(data), 0, 0)
            size := returndatasize()
        }
        if (!ok || size > MAX_ANSWER) return (false, "");
        ret = new bytes(size);
        assembly ("memory-safe") {
            returndatacopy(add(ret, 32), 0, size)
        }
    }

    /// @dev Reads the one dynamic `bytes` or `string` an ABI encoding starts with, checking its offset and
    ///      length against the bytes actually present (`abi.decode` would revert on a bad answer).
    function _dynamic(bytes memory enc) internal pure returns (bool, bytes memory out) {
        uint256 n = enc.length;
        if (n < 32) return (false, "");
        uint256 off;
        assembly ("memory-safe") {
            off := mload(add(enc, 32))
        }
        if (off > n - 32) return (false, "");
        uint256 len;
        assembly ("memory-safe") {
            len := mload(add(add(enc, 32), off))
        }
        if (len > n - 32 - off) return (false, "");
        out = new bytes(len);
        assembly ("memory-safe") {
            mcopy(add(out, 32), add(add(enc, 64), off), len)
        }
        return (true, out);
    }

    /// @dev True if `r` is exactly one ABI-encoded address, with clean upper bits, equal to `account`.
    function _isAddress(bytes memory r, address account) internal pure returns (bool) {
        if (r.length != 32) return false;
        uint256 word = uint256(bytes32(r));
        return word >> 160 == 0 && address(uint160(word)) == account;
    }

    function _revertWith(bytes4 selector) internal pure {
        assembly ("memory-safe") {
            mstore(0, selector)
            revert(0, 4)
        }
    }

    // ------------------------------------------------------------------ enrollment bookkeeping

    /// @dev Records `node` as enrolled to `account` and `agentId`. The public `enroll` (module 2) runs the
    ///      ENS and ERC-8004 checks first. Re-enrolling the same identity keeps its record; a different
    ///      account or agentId for the node starts a new record. Each node, account and agentId has at
    ///      most one enrolled record: enrolling another unenrolls the old one.
    ///      A negative score follows each part of the identity: the record enrolled starts at the lowest
    ///      of its own score and the scores of the latest records for its node, account and agentId,
    ///      never above 0 from them. Moving to another record reverts `TradesPending` while any of those
    ///      records still has trades queued, so no grade lands on a record the agent has left.
    function _enroll(bytes32 node, address account, uint256 agentId, bytes memory dnsName) internal {
        if (node == bytes32(0) || account == address(0)) revert NameNotResolved();
        if (blockedNode[node] || blockedAccount[account] || blockedAgentId[agentId]) revert PreviouslyBlocked();

        uint256 idx = nodeToIdx[node];
        if (idx != 0) {
            Agent storage cur = _agents[idx - 1];
            if (cur.account != account || cur.agentId != agentId) idx = 0; // a new record for this node
        }
        int32 inherited = _inherit(idx, nodeToIdx[node]);
        inherited = _min(inherited, _inherit(idx, _lastIdxOfAccount[account]));
        inherited = _min(inherited, _inherit(idx, _lastIdxOfAgentId[agentId]));

        bytes32 prev = nodeOf[account];
        if (prev != bytes32(0) && prev != node) _unenroll(prev);
        uint256 prevOfId = _lastIdxOfAgentId[agentId];
        if (prevOfId != idx) _unenrollRecord(prevOfId);

        Agent storage a;
        if (idx != 0) {
            a = _agents[idx - 1];
            if (inherited < a.score) a.score = inherited;
        } else {
            _unenroll(node);
            a = _agents.push();
            a.node = node;
            a.account = account;
            a.agentId = agentId;
            a.score = inherited;
            idx = _agents.length;
            nodeToIdx[node] = idx;
        }
        a.enrolled = true;
        a.dnsName = dnsName;
        nodeOf[account] = node;
        _lastIdxOfAccount[account] = idx;
        _lastIdxOfAgentId[agentId] = idx;
        emit Enrolled(node, account, agentId);
    }

    /// @dev The score a record enrolled as `target` (index + 1, 0 for a new record) takes from the earlier
    ///      record `other`: its score if negative, else 0. Reverts `PreviouslyBlocked` if `other` is
    ///      blocked through any of its parts (a part it does not share with the new record can be the
    ///      blocked one), and `TradesPending` if `other` is a different record with trades queued.
    function _inherit(uint256 target, uint256 other) internal view returns (int32) {
        if (other == 0 || other == target) return 0;
        Agent storage o = _agents[other - 1];
        if (_isBlocked(o)) revert PreviouslyBlocked();
        if (o.pending0 != 0) revert TradesPending();
        return o.score < 0 ? o.score : int32(0);
    }

    /// @dev Clears the node's enrollment. Its record and any blocks stay.
    function _unenroll(bytes32 node) internal {
        _unenrollRecord(nodeToIdx[node]);
    }

    /// @dev Clears record `idxPlusOne`'s enrollment, if it is enrolled. An enrolled record is always its
    ///      node's current record, so this never touches a newer record for the same node.
    function _unenrollRecord(uint256 idxPlusOne) internal {
        if (idxPlusOne == 0) return;
        Agent storage a = _agents[idxPlusOne - 1];
        if (!a.enrolled) return;
        a.enrolled = false;
        if (nodeOf[a.account] == a.node) delete nodeOf[a.account];
        emit Unenrolled(a.node);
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
            R: uint32(R),
            minAmount0: uint128(minAmount0)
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

    /// @notice The tier and fee an enrolled node's own account would pay now for a swap of `amount0`
    ///         token0 base units. A blocked node quotes BLOCKED, even after it is unenrolled; any other
    ///         node that is not enrolled quotes ANON.
    function quote(bytes32 node, uint256 amount0) external view returns (Tier tier, uint24 fee) {
        uint256 idx = nodeToIdx[node];
        if (idx == 0) return (Tier.ANON, feeAnon);
        if (_isBlocked(_agents[idx - 1])) return (Tier.BLOCKED, 0);
        if (!_agents[idx - 1].enrolled) return (Tier.ANON, feeAnon);
        tier = _tierFor(_agents[idx - 1], amount0);
        fee = _feeOf(tier);
    }

    function pendingCount() external view returns (uint256) {
        return tail - head;
    }

    function _isBlocked(Agent storage a) internal view returns (bool) {
        return blockedNode[a.node] || blockedAccount[a.account] || blockedAgentId[a.agentId];
    }

    // ------------------------------------------------------------------ math helpers

    /// @dev Lowercase hex with a 0x prefix, as ENSIP-25 writes the registry's ERC-7930 address.
    function _hex(bytes memory b) internal pure returns (string memory) {
        bytes memory out = new bytes(2 + 2 * b.length);
        out[0] = "0";
        out[1] = "x";
        bytes16 digits = "0123456789abcdef";
        for (uint256 i; i < b.length; ++i) {
            out[2 + 2 * i] = digits[uint8(b[i]) >> 4];
            out[3 + 2 * i] = digits[uint8(b[i]) & 0x0f];
        }
        return string(out);
    }

    function _min(int32 a, int32 b) internal pure returns (int32) {
        return a < b ? a : b;
    }

    function _abs(int128 x) internal pure returns (uint128) {
        return x < 0 ? uint128(uint256(-int256(x))) : uint128(x);
    }

    function _addCapped(uint128 a, uint256 b) internal pure returns (uint128) {
        uint256 sum = uint256(a) + b;
        return sum > type(uint128).max ? type(uint128).max : uint128(sum);
    }

    function _subFloor(uint128 a, uint256 b) internal pure returns (uint128) {
        return b >= a ? 0 : uint128(a - b);
    }
}
