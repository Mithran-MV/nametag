import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Address } from "viem";

const file = fileURLToPath(new URL("../../deployments/sepolia.json", import.meta.url));

export type Agent = { name: string; account: Address; agentId: string; setupBlock: string };

export type Pool = {
  hook: Address;
  ntUSD: Address;
  ntETH: Address;
  currency0: Address;
  currency1: Address;
  tickSpacing: number;
  fee: number;
  poolId: `0x${string}`;
  sqrtPriceX96: string;
  minAmount0: string;
  positionTokenId: string;
  deployBlock: number;
};

export type Deployments = {
  chainId: number;
  publicRpc: string;
  ens: Record<
    | "universalResolver"
    | "rootRegistry"
    | "ethRegistry"
    | "ethRegistrar"
    | "verifiableFactory"
    | "permissionedResolverImpl"
    | "userRegistryImpl"
    | "mockUSDC",
    Address
  >;
  erc8004: { identityRegistry: Address; identityRegistryErc7930: `0x${string}` };
  uniswap: {
    poolManager: Address;
    positionManager: Address;
    stateView: Address;
    permit2: Address;
    poolSwapTest: Address;
    poolModifyLiquidityTest: Address;
    create2Deployer: Address;
    universalRouters: Address[];
  };
  nametag?: {
    parent?: { label: string; name: string; owner: Address; resolver?: Address; subregistry?: Address };
    agents?: Record<string, Agent>;
    /** Written by script/Deploy.s.sol. */
    pool?: Pool;
    /** Holds the score setter role and the prune roles; never the deployer. */
    keeper?: { account: Address };
    /** Fleet accounts with no identity (SPEC section 3, agents/). */
    accounts?: Record<string, Address>;
  };
};

export function readDeployments(): Deployments {
  return JSON.parse(readFileSync(file, "utf8")) as Deployments;
}

export function writeDeployments(d: Deployments): void {
  writeFileSync(file, `${JSON.stringify(d, null, 2)}\n`);
}
