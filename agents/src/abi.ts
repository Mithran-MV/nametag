import { parseAbi } from "viem";

/**
 * The ABIs the agents, the server and the page call: the Nametag hook, v4's PoolManager and StateView,
 * the test tokens and PoolSwapTest. No side effects, so the browser bundle can import this file.
 */
export const hookAbi = parseAbi([
  "struct AgentInfo { address account; uint256 agentId; bool enrolled; bool blocked; int32 score; uint32 graded; uint128 allowance0; uint128 pending0; }",
  "struct Params { uint24 feeAnon; uint24 feeBase; uint24 feeTrusted; uint32 W; uint16 thetaBps; uint8 K; uint32 M; int32 GOOD; int32 FLOOR; int32 REWARD; int32 PENALTY; int32 scoreMax; uint32 C; uint32 R; uint128 minAmount0; }",
  "function params() view returns (Params)",
  "function enroll(bytes dnsName, address account, uint256 agentId) returns (bytes32)",
  "function refresh(bytes32 node)",
  "function checkpoint()",
  "function grade(uint256 max) returns (uint256)",
  "function agentOf(bytes32 node) view returns (AgentInfo)",
  "function nodeOf(address account) view returns (bytes32)",
  "function quote(bytes32 node, uint256 amount0) view returns (uint8 tier, uint24 fee)",
  "function pendingCount() view returns (uint256)",
  "function snapCount() view returns (uint256)",
  "function blockedNode(bytes32 node) view returns (bool)",
  "event Enrolled(bytes32 indexed node, address indexed account, uint256 agentId)",
  "event Unenrolled(bytes32 indexed node)",
  "event SwapPriced(bytes32 indexed node, uint8 tier, uint24 fee, uint128 amount0)",
  "event Graded(bytes32 indexed node, bool toxic, int32 score, uint32 graded, uint128 allowance)",
  "event GradeExpired(bytes32 indexed node)",
  "event AgentBlocked(bytes32 indexed node)",
  "error AgentBlocked(bytes32 node)",
  "error NotTheAccount()",
  "error NameNotResolved()",
  "error RegistryLinkMissing()",
  "error AgentNotOwned()",
  "error BackLinkMissing()",
  "error PreviouslyBlocked()",
  "error Locked()",
  "error OutOfGas()",
]);

/** PoolManager's Swap event and the wrapper it reverts with when a hook reverts (v4-core). */
export const managerAbi = parseAbi([
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
  "error WrappedError(address target, bytes4 selector, bytes reason, bytes details)",
  "error HookCallFailed()",
]);

export const stateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getFeeGrowthGlobals(bytes32 poolId) view returns (uint256 feeGrowthGlobal0, uint256 feeGrowthGlobal1)",
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
]);

export const tokenAbi = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
]);

export const swapTestAbi = [
  {
    type: "function",
    name: "swap",
    stateMutability: "payable",
    inputs: [
      {
        name: "key",
        type: "tuple",
        components: [
          { name: "currency0", type: "address" },
          { name: "currency1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "hooks", type: "address" },
        ],
      },
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "zeroForOne", type: "bool" },
          { name: "amountSpecified", type: "int256" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
      {
        name: "testSettings",
        type: "tuple",
        components: [
          { name: "takeClaims", type: "bool" },
          { name: "settleUsingBurn", type: "bool" },
        ],
      },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [{ name: "delta", type: "int256" }],
  },
] as const;
