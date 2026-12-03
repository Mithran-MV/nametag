# Uniswap v4 hook on Sepolia: notes (read 2026-12-03)
Docs moved: docs.uniswap.org 301s to developers.uniswap.org. Machine-readable: http://developers.uniswap.org/llms.mdx/docs/protocols/v4/<page>
Source code read from GitHub main (cloned 2026-12-03): v4-core HEAD bea7f6d (2026-10-23), v4-periphery HEAD c6e4754 (2026-10-26), universal-router HEAD 2026-11-09, uniswapfoundation/v4-template.

## 1. Sepolia (11155111) deployments
Source: https://developers.uniswap.org/contracts/v4/deployments (llms.mdx variant). Page warns: do not assume same addresses across chains.
- PoolManager 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543
- PositionManager 0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4
- Universal Router 0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b (also listed: 2.1.1 0x7dfd4f31be6814d2906bde155c3e1b146eac1468; 2.1.2 0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3)
- Quoter 0x68aFa8b853cAa7a2D40B0F6AEE5C4DbC147C8244
- StateView 0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c
- ReservesLens 0x0000001b173C3bbF3984D417d8614E3eed34865B
- PoolSwapTest 0x9b6b46e2c869aa39918db7f52f5557fe577b6eee
- PoolModifyLiquidityTest 0x0c478023803a644c94c4ce1c1e7b9a087e411b0a
- Permit2 0x000000000022D473030F116dDEE9F6B43aC78BA3
- CREATE2 deployer proxy (forge script) 0x4e59b44847b379578588920cA78FbF26c0B4956C (template README + hook-deployment guide)
Checked via eth_call (publicnode Sepolia RPC): code exists at all of the above I probed.

## 2. Dynamic fee
Sources: v4-core src/interfaces/IHooks.sol, src/libraries/LPFeeLibrary.sol, src/libraries/Hooks.sol (github.com/Uniswap/v4-core)
- `function beforeSwap(address sender, PoolKey calldata key, SwapParams calldata params, bytes calldata hookData) external returns (bytes4, BeforeSwapDelta, uint24);`
- `function afterSwap(address sender, PoolKey calldata key, SwapParams calldata params, BalanceDelta delta, bytes calldata hookData) external returns (bytes4, int128);`
- Pool init: PoolKey.fee = LPFeeLibrary.DYNAMIC_FEE_FLAG (0x800000). Initial fee is 0 until the hook sets one.
- Return `fee | LPFeeLibrary.OVERRIDE_FEE_FLAG` (0x400000) as third value. Fee in hundredths of a bip; MAX_LP_FEE = 1_000_000 (100%). Override flag set + fee > MAX reverts LPFeeTooLarge; no flag = current LP fee used. Return length must be exactly 96 bytes. Override only honoured when key.fee.isDynamicFee() (Hooks.sol beforeSwap).
- Return selector `IHooks.beforeSwap.selector`, delta `BeforeSwapDeltaLibrary.ZERO_DELTA`.
- Revert in beforeSwap reverts the whole swap (use for blocked identities).
- Flags: BEFORE_SWAP_FLAG = 1<<7, AFTER_SWAP_FLAG = 1<<6 (Hooks.sol). No returns-delta flags needed for fee-only hook.

## 3. Real swapper identity
- `sender` in beforeSwap = msg.sender of PoolManager.swap, i.e. the router (Hooks.sol passes msg.sender).
- IMsgSender: `function msgSender() external view returns (address);` doc: "provides a way for integrating contracts (e.g. hooks) to access the original caller address." Source: v4-periphery src/interfaces/IMsgSender.sol
- Implemented by: PositionManager (returns _getLocker()), V4Router/BaseActionsRouter (abstract), V4Quoter, and Universal Router (contracts/base/Dispatcher.sol: "returns the initiator of the lock"). On-chain probe: selector 0xd737d0c7 returns 0x0 (no revert) on Sepolia UR 0x3A9D.., 0x7E4f.., 0x7dfd.., and PositionManager. So deployed UR has it; value is non-zero only mid-execute.
- Official guide: https://developers.uniswap.org/contracts/v4/guides/accessing-msg.sender-using-hook : "Maintain a trusted list of swap routers in the hook." / "If trusted, call msgSender() view function on the router to retrieve the original EOA." / "make sure that you verify the contracts are valid before adding them to the list of trusted routers." Names Universal Router and z0r0z/v4-router as examples.
- Caveat (my reading of the guide's sample): sample never consults its verifiedRouters mapping and addRouter has no access control. Do not copy as-is. Use: onlyOwner allowlist, require(allowlist[sender]), then try IMsgSender(sender).msgSender().
- PositionManager comment: "msgSender() should ONLY be used if this is called from within the unlockCallback, unless the codepath has reentrancy protection".
- Alternative: hookData carrying (swapper, signature/EIP-712) checked in hook. Not documented officially as a pattern: UNKNOWN whether any audited hook recommends it; Codehawks findings mention it (secondary).
- PoolSwapTest (Sepolia test router) msgSender(): UNKNOWN (not probed/ read).

## 4. Deployment
- HookMiner now at v4-periphery src/utils/HookMiner.sol per template imports, BUT it is absent from v4-periphery main (only test/shared/HookMiner.sol). Template import path resolves via pinned submodule lib/uniswap-hooks/lib/v4-periphery. Source wins: pin the template's submodules.
- `HookMiner.find(address deployer, uint160 flags, bytes memory creationCode, bytes memory constructorArgs) internal view returns (address, bytes32)`; masks flags to bottom 14 bits (ALL_HOOK_MASK). Deploy `new Hook{salt: salt}(IPoolManager(pm))` from the CREATE2 proxy, then require(addr == mined).
- Template: https://github.com/uniswapfoundation/v4-template : foundry.toml solc 0.8.30, evm_version cancun, via_ir false, ffi true; submodules forge-std, openzeppelin/uniswap-hooks (rev e59fe72), akshatmittal/hookmate; scripts 00_DeployHook, 01_CreatePoolAndAddLiquidity, 02_AddLiquidity, 03_Swap. README: use stable Foundry (not nightly); `forge install`, `forge test`; `cast wallet import`. Local Foundry here: forge/cast 1.9.0.
- Flags must match in getHookCalls(), HookMiner flags arg, and address.

## 5. External calls and state
Source: https://developers.uniswap.org/docs/protocols/v4/security (llms.mdx)
- "Any external call made during beforeSwap, afterSwap, or liquidity callbacks reopens the entire execution environment." "assume every piece of state may change before the callback sequence completes." "Nested callbacks can overwrite internal state or read partially updated values." "Reentrancy protection must cover all externally exposed paths."
- No gas cap on hooks stated. External calls to ENS from a hook are allowed technically; UNKNOWN whether any docs recommend it. Safer: read an identity registry/cache on your own contract, resolve ENS off-chain or via a keeper.
- Trail of Bits: https://blog.trailofbits.com/2026/07/30/building-secure-uniswap-v4-hooks/ (not read in full).

## 6. Uniswap API
https://developers.uniswap.org/docs/trading/swapping-api/supported-chains.md lists Ethereum Sepolia 11155111, Base Sepolia, Unichain Sepolia as "accessible via the API". Whether a custom hook pool on Sepolia is routable: UNKNOWN (hooks_options V4_HOOKS_INCLUSIVE seen only in search snippets).

## 7. CCA
Continuous Clearing Auction: Uniswap's token-sale/price-discovery mechanism in the Liquidity Launchpad; auction proceeds can seed a v4 pool (blog.uniswap.org/continuous-clearing-auctions, search snippet only). Sepolia factory per http://developers.uniswap.org/llms.mdx/docs/liquidity/liquidity-launchpad/deployments : v2.1.0 0x000000001F26a0044BaA66024e7b6599c61963F8; v2.0.0 0x00cCa200BF124dBfA848937c553864f4B4CE0632 (older v1.0.0-candidate 0x0000ccaDF55C911a2FbC0BB9d2942Aa77c6FAa1D is obsolete). Not relevant to this build.

## UNKNOWN
- Whether PoolSwapTest / Quoter expose msgSender(); probe with eth_call before relying.
- Which Sepolia UR address the Uniswap web UI/API uses (API page says 0x7E4f..; deployments page lists 0x3A9D.. first).
- Hook gas limits for ENS resolution; ENS Sepolia registry interplay (separate research).
- Trading API routing to a custom hook pool; check by quoting with hooksOptions on 11155111.
- Official statement on hookData-signature pattern.
