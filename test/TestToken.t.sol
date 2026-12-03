// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {TestToken} from "../src/TestToken.sol";

contract TestTokenTest is Test {
    // ntUSD: 6 decimals. Faucet 1,000 ntUSD = 1_000_000_000 base units (6 decimals).
    uint256 constant USD_FAUCET = 1_000_000_000;
    // Initial supply for the seeded LP position: 10,000,000 ntUSD = 10_000_000_000_000 base units (6 decimals).
    uint256 constant USD_SUPPLY = 10_000_000_000_000;

    address deployer = makeAddr("deployer");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    TestToken usd;

    function setUp() public {
        vm.warp(1_765_000_000);
        usd = new TestToken("Nametag test USD", "ntUSD", 6, USD_FAUCET, deployer, USD_SUPPLY);
    }

    function test_metadataAndInitialSupply() public view {
        assertEq(usd.name(), "Nametag test USD");
        assertEq(usd.symbol(), "ntUSD");
        assertEq(usd.decimals(), 6);
        assertEq(usd.balanceOf(deployer), USD_SUPPLY);
        assertEq(usd.totalSupply(), USD_SUPPLY);
    }

    function test_eighteenDecimals() public {
        TestToken eth = new TestToken("Nametag test ETH", "ntETH", 18, 1 ether, deployer, 0);
        assertEq(eth.decimals(), 18);
        assertEq(eth.totalSupply(), 0);
    }

    function test_mintSendsFaucetAmount() public {
        vm.prank(bob);
        usd.mint(alice);
        assertEq(usd.balanceOf(alice), USD_FAUCET);
        assertEq(usd.balanceOf(bob), 0);
    }

    function test_mintTwiceWithin24HoursReverts() public {
        usd.mint(alice);
        uint256 nextAt = block.timestamp + 24 hours;
        vm.warp(block.timestamp + 24 hours - 1);
        vm.expectRevert(abi.encodeWithSelector(TestToken.TooSoon.selector, nextAt));
        usd.mint(alice);
    }

    function test_mintAgainAfter24Hours() public {
        usd.mint(alice);
        vm.warp(block.timestamp + 24 hours);
        usd.mint(alice);
        assertEq(usd.balanceOf(alice), 2 * USD_FAUCET);
    }

    function test_limitIsPerRecipient() public {
        usd.mint(alice);
        usd.mint(bob);
        assertEq(usd.balanceOf(alice), USD_FAUCET);
        assertEq(usd.balanceOf(bob), USD_FAUCET);
    }
}
