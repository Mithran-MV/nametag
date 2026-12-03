import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Address } from "viem";

const file = fileURLToPath(new URL("../../deployments/sepolia.json", import.meta.url));

export type Agent = { name: string; account: Address; agentId: string; setupBlock: string };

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
  uniswap: Record<string, Address>;
  nametag?: {
    parent?: { label: string; name: string; owner: Address; resolver?: Address; subregistry?: Address };
    agents?: Record<string, Agent>;
  };
};

export function readDeployments(): Deployments {
  return JSON.parse(readFileSync(file, "utf8")) as Deployments;
}

export function writeDeployments(d: Deployments): void {
  writeFileSync(file, `${JSON.stringify(d, null, 2)}\n`);
}
