// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title TestToken
/// @notice Labelled stand-in (SPEC section 6): a test token for the Nametag pool on Sepolia.
///         Anyone can claim a fixed faucet amount for an address, at most once per 24 hours per address.
///         The deployer receives an initial supply for the project's seeded LP position.
contract TestToken is ERC20 {
    uint256 public constant COOLDOWN = 24 hours;

    uint8 private immutable _decimals;
    /// @notice Base units sent by one `mint`, in this token's decimals.
    uint256 public immutable faucetAmount;
    /// @notice Earliest timestamp at which `to` can receive the faucet amount again.
    mapping(address to => uint256) public nextMintAt;

    error TooSoon(uint256 nextAt);

    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        uint256 faucetAmount_,
        address initialHolder,
        uint256 initialSupply
    ) ERC20(name_, symbol_) {
        _decimals = decimals_;
        faucetAmount = faucetAmount_;
        if (initialSupply > 0) _mint(initialHolder, initialSupply);
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    /// @notice Sends `faucetAmount` to `to`. Reverts `TooSoon` if `to` received it in the last 24 hours.
    function mint(address to) external {
        uint256 nextAt = nextMintAt[to];
        if (block.timestamp < nextAt) revert TooSoon(nextAt);
        nextMintAt[to] = block.timestamp + COOLDOWN;
        _mint(to, faucetAmount);
    }
}
