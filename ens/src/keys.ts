import { concat, keccak256, stringToHex, type Hex } from "viem";

/**
 * Each fleet agent's key is derived from the deployer key and the agent's label, so the project keeps
 * one secret (in .env) and every agent still has its own account and nonce sequence. Only the agent
 * runner signs with an agent key; the setup script uses it once, for the agent's ERC-8004 entry.
 */
export function agentKey(deployerKey: Hex, label: string): Hex {
  if (!/^[a-z0-9-]+$/.test(label)) throw new Error(`bad agent label ${label}`);
  return keccak256(concat([deployerKey, stringToHex(`nametag/agent/${label}`)]));
}
