# Uniswap v4 hook + pool deploy on Sepolia from forge scripts (read 2026-12-04)
V = verified (read pinned source / ran forge --help), S = docs only. P = lib/uniswap-hooks/lib. Pins: v4-core a7cf038c, v4-periphery eeb3eff2 (V, git rev-parse).
Sepolia addresses: see docs/FACTS.md (not re-verified).
Remappings in repo (V, remappings.txt): @uniswap/v4-core/, @uniswap/v4-periphery/, permit2/, hookmate/ already set.

## 1. Hook deploy (CREATE2)
- V forge-std Base.sol:16 `address internal constant CREATE2_FACTORY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;` (lib/forge-std/src/Base.sol)
- S forge routes `new C{salt:s}(args)` under broadcast through that deployer by default; needs the proxy code on chain (FACTS says present on Sepolia); override with `--create2-deployer` or foundry.toml `create2_deployer`. https://www.getfoundry.sh/guides/deterministic-deployments-using-create2. So the hook's CREATE2 deployer = CREATE2_FACTORY, NOT the script contract, and NOT the EOA (do not pass address(this)).
- V `import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";` (P/v4-periphery/src/utils/HookMiner.sol:23)
  `function find(address deployer, uint160 flags, bytes memory creationCode, bytes memory constructorArgs) internal view returns (address, bytes32)`; flags masked to bottom 14 bits; MAX_LOOP 160_444; skips addresses with code.
- Snippet (template pattern, V):
  uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG);
  bytes memory args = abi.encode(poolManager /*, other ctor args*/);
  (address want, bytes32 salt) = HookMiner.find(CREATE2_FACTORY, flags, type(Hook).creationCode, args);
  vm.startBroadcast(); Hook h = new Hook{salt: salt}(poolManager /*, ...*/); vm.stopBroadcast();
  require(address(h) == want, "hook address mismatch");
  Ctor args in `args` must be identical (same types, same values) to the real ctor call. Mine OUTSIDE the broadcast (ffi not needed).
- Template v4-template main (commit 1fbf955, S/read raw): https://github.com/uniswapfoundation/v4-template/tree/main/script
  - 00_DeployHook.s.sol https://github.com/uniswapfoundation/v4-template/blob/main/script/00_DeployHook.s.sol : exactly the snippet above (Counter, flags BEFORE_SWAP|AFTER_SWAP|BEFORE/AFTER liquidity).
  - 01_CreatePoolAndAddLiquidity.s.sol (.../script/01_CreatePoolAndAddLiquidity.s.sol): PoolKey, TickMath, LiquidityAmounts, then ONE `positionManager.multicall{value}(bytes[2])` = [initializePool(poolKey, startingPrice, hookData)... see warning, modifyLiquidities(abi.encode(actions, mintParams), block.timestamp+3600)], with tokenApprovals() before it, all inside one broadcast.
  - script/base/LiquidityHelpers.sol: _mintLiquidityParams, tokenApprovals, truncateTickSpacing. 02_AddLiquidity, 03_Swap (uses hookmate IUniswapV4Router04.swapExactTokensForTokens, not PoolSwapTest).
  - base/BaseScript.sol on main inherits hookmate Deployers (`deployArtifacts()`), a different shape from our pinned lib; we do NOT need it. Hardcoded tokens/hook in BaseScript are placeholders.
  - WARNING docs-vs-source: template main calls `initializePool.selector, poolKey, startingPrice, hookData` (3 args). Pinned periphery eeb3eff2 has 2 args (V, below). Source wins: use 2 args.

## 2. Pool init, dynamic fee
- V `PositionManager.initializePool(PoolKey calldata key, uint160 sqrtPriceX96) external payable returns (int24)` (P/v4-periphery/src/base/PoolInitializer_v4.sol:13); try/catch around poolManager.initialize, returns type(int24).max on failure (does not revert if already initialized).
- Direct: IPoolManager.initialize(PoolKey memory key, uint160 sqrtPriceX96) returns (int24 tick) (S/known; hook.beforeInitialize runs).
- V PoolKey = {Currency currency0; Currency currency1; uint24 fee; int24 tickSpacing; IHooks hooks}; currency0 < currency1 by address. Dynamic: fee = LPFeeLibrary.DYNAMIC_FEE_FLAG (0x800000, FACTS). sqrtPriceX96 for 1:1 = 2**96 (template). Decimal mismatch (e.g. 6 vs 18) needs a matching price/ticks.
- multicall (V Multicall_v4.sol:10) uses delegatecall, so msg.sender stays the EOA for both calls. `multicall(bytes[] calldata) external payable returns (bytes[] memory)`.

## 3. Seed liquidity via PositionManager (V, P/v4-periphery)
- Approvals (V template LiquidityHelpers): per token `IERC20.approve(permit2, max)` then `IAllowanceTransfer.approve(address token, address spender, uint160 amount, uint48 expiration)` (permit2/src/interfaces/IAllowanceTransfer.sol:123) with spender = PositionManager, amount type(uint160).max, expiration type(uint48).max. Permit2 = FACTS address.
- `IPositionManager.modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable` (src/interfaces/IPositionManager.sol:40). unlockData = abi.encode(bytes actions, bytes[] params).
- Actions (V src/libraries/Actions.sol): MINT_POSITION=0x02, SETTLE_PAIR=0x0d, CLOSE_CURRENCY=0x12, SWEEP (in template, for ETH).
- Encode (V template; decode order from PositionManager.sol:212-223 `decodeMintParams`):
  actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
  params[0] = abi.encode(poolKey, tickLower, tickUpper, liquidity /*uint256*/, amount0Max /*uint128*/, amount1Max /*uint128*/, recipient, hookData);
  params[1] = abi.encode(poolKey.currency0, poolKey.currency1);
  (SWEEP x2 only needed when a currency is native ETH; skip for ERC20 pairs.)
- Liquidity math: V `import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";` `getLiquidityForAmounts(uint160 sqrtPriceX96, uint160 sqrtPriceAX96, uint160 sqrtPriceBX96, uint256 amount0, uint256 amount1) internal pure returns (uint128)`. Template imports the v4-core/test/utils copy instead (also present at P/v4-core/test/utils/LiquidityAmounts.sol); same name, pick one to avoid ambiguity.
- Ticks must be multiples of tickSpacing; use TickMath.getSqrtPriceAtTick, template truncateTickSpacing.
- Hook with only beforeInitialize|beforeSwap|afterSwap: no add/remove liquidity callbacks run, so hookData for mint is empty bytes and nothing extra is needed. beforeInitialize runs inside initializePool, so it must not revert for our key (S: reasoning from Hooks.sol flags).
- Mint gives the NFT to `recipient`; amountMax slippage caps are required (template uses amount+1).

## 4. Swapping via PoolSwapTest (Sepolia 0x9b6b46e2..., FACTS)
- V P/v4-core/src/test/PoolSwapTest.sol:30-35:
  struct TestSettings { bool takeClaims; bool settleUsingBurn; }
  function swap(PoolKey memory key, SwapParams memory params, TestSettings memory testSettings, bytes memory hookData) external payable returns (BalanceDelta delta)
- V SwapParams defined in v4-core/src/types/PoolOperation.sol:19 (NOT IPoolManager at a7cf038): struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; } amountSpecified < 0 = exact input. Import `{SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol"`.
- V Settling: callback uses data.sender = msg.sender; currency.settle(manager, data.sender, amount, burn=false) => pulls via ERC20 transferFrom(msg.sender -> PoolManager) (settle body in PoolTestBase/CurrencyLibrary, not opened: S). So: IERC20(tokenIn).approve(poolSwapTest, amount) from the swapper EOA; no Permit2. takeClaims=false, settleUsingBurn=false for plain ERC20.
- V Hook sees sender = PoolSwapTest address; PoolSwapTest has no msgSender() (FACTS). Nametag does not take the swapper from hookData (hookData names only the node): for a router not on the allowlist, the submitter is `tx.origin` (SPEC section 4), so agents swap from their own EOA through PoolSwapTest.
- Price limits (V P/v4-core/test/utils/Deployers.sol:43-44): MIN_PRICE_LIMIT = TickMath.MIN_SQRT_PRICE + 1 = 4295128740; MAX_PRICE_LIMIT = TickMath.MAX_SQRT_PRICE - 1 = 1461446703485210103287273052203988822378723970341 (TickMath.sol:31,33). zeroForOne ? MIN_PRICE_LIMIT : MAX_PRICE_LIMIT.
- viem ABI (derived from signature above, S/untested): 
  abi: [{type:'function',name:'swap',stateMutability:'payable',inputs:[{name:'key',type:'tuple',components:[{name:'currency0',type:'address'},{name:'currency1',type:'address'},{name:'fee',type:'uint24'},{name:'tickSpacing',type:'int24'},{name:'hooks',type:'address'}]},{name:'params',type:'tuple',components:[{name:'zeroForOne',type:'bool'},{name:'amountSpecified',type:'int256'},{name:'sqrtPriceLimitX96',type:'uint160'}]},{name:'testSettings',type:'tuple',components:[{name:'takeClaims',type:'bool'},{name:'settleUsingBurn',type:'bool'}]},{name:'hookData',type:'bytes'}],outputs:[{name:'delta',type:'int256'}]}]
  (BalanceDelta is a user-defined int256 => ABI int256.)

## 5. Verification (forge 1.9.0, V from `forge verify-contract --help`)
- Flags exist: --chain/-c, --verifier etherscan|sourcify|blockscout|oklink|custom, --verifier-api-key / -e,--etherscan-api-key, --verifier-url, --constructor-args <ARGS> (alias --encoded-constructor-args), --constructor-args-path, --guess-constructor-args, --compiler-version, --num-of-optimizations, --watch, --license-type.
- Cmd: `forge verify-contract <ADDR> src/Hook.sol:Hook --chain sepolia --verifier etherscan --constructor-args $(cast abi-encode "constructor(address)" <PM>) --watch` with ETHERSCAN_API_KEY in env (key read from env; ran only --help, nothing sent). Etherscan v2 endpoint default in 1.9.0: UNKNOWN: check `--verifier-url https://api.etherscan.io/v2/api?chainid=11155111` if default 404s.
- Script: `forge script script/X.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --verify --verifier etherscan` (--verify and --resume exist in `forge script --help`, V). Hook deployed via CREATE2 proxy: verify may need separate verify-contract with the mined address.
- Sourcify (no key): `forge verify-contract <ADDR> src/Hook.sol:Hook --chain sepolia --verifier sourcify` (shown in the help examples, V).
- Etherscan free key, no card: https://docs.etherscan.io/supported-chains row "Sepolia Testnet | 11155111 | Testnet | Free tier available"; "Source code and ABI endpoints are available on all chains for every API plan, including the Free Tier." (S). Free signup at etherscan.io/register (S, search summary). Card requirement not mentioned anywhere I read: UNKNOWN: confirm at signup. Free limits conflict across docs (3 vs 5 calls/s, 100k/day).
