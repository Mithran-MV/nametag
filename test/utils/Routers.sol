// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {CurrencySettler} from "v4-core/test/utils/CurrencySettler.sol";

/// @notice Test router that reports its caller through `msgSender()`, the way Universal Router and
///         v4-periphery's V4Router do. The hook allowlists it in tests to exercise the router path.
contract MsgSenderRouter is IUnlockCallback {
    using CurrencySettler for Currency;

    IPoolManager public immutable manager;
    address private transient _locker;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function swap(PoolKey memory key, SwapParams memory params, bytes memory hookData)
        external
        returns (BalanceDelta delta)
    {
        _locker = msg.sender;
        delta = abi.decode(manager.unlock(abi.encode(msg.sender, key, params, hookData)), (BalanceDelta));
        _locker = address(0);
    }

    /// @dev Not `view` so a subclass can try a state-changing call; the hook calls it with STATICCALL.
    function msgSender() public virtual returns (address) {
        return _locker;
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "only manager");
        (address payer, PoolKey memory key, SwapParams memory params, bytes memory hookData) =
            abi.decode(data, (address, PoolKey, SwapParams, bytes));
        BalanceDelta delta = manager.swap(key, params, hookData);
        _settle(key.currency0, payer, delta.amount0());
        _settle(key.currency1, payer, delta.amount1());
        return abi.encode(delta);
    }

    function _settle(Currency currency, address payer, int128 amount) private {
        if (amount < 0) currency.settle(manager, payer, uint256(uint128(-amount)), false);
        else if (amount > 0) currency.take(manager, payer, uint256(uint128(amount)), false);
    }
}

interface IGrade {
    function grade(uint256 max) external returns (uint256);
}

/// @notice An allowlisted router that misbehaves: its `msgSender()` tries to call the hook's `grade`
///         while the swap is in progress. Used to prove the transient lock.
contract ReentrantRouter is MsgSenderRouter {
    IGrade public hook;

    constructor(IPoolManager manager_) MsgSenderRouter(manager_) {}

    function setHook(IGrade hook_) external {
        hook = hook_;
    }

    function msgSender() public override returns (address) {
        hook.grade(1);
        return super.msgSender();
    }
}
