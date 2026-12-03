import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { addEnsContracts } from "@ensdomains/ensjs";

import { readDeployments } from "./deployments.ts";
import { agentKey } from "./keys.ts";

const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Sepolia with the ENS contract addresses ensjs needs. */
export const chain = addEnsContracts(sepolia);

/** RPC_URL from .env if set, else the public endpoint in the deployments file. Never printed. */
export function rpcUrl(): string {
  return process.env.RPC_URL || readDeployments().publicRpc;
}

export const publicClient = createPublicClient({ chain, transport: http(rpcUrl()) });

/** The deployer signs every ENS write. Its key comes only from .env and is never printed. */
export function deployerKey(): Hex {
  const key = process.env.DEPLOYER_PRIVATE_KEY;
  if (!key) throw new Error("DEPLOYER_PRIVATE_KEY is not set in .env");
  return (key.startsWith("0x") ? key : `0x${key}`) as Hex;
}

export function walletFor(key: Hex) {
  return createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(rpcUrl()) });
}

/** Error text with any URL removed, so an RPC URL with a key in it never reaches the console. */
export function redact(err: unknown): string {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err);
  return text.replace(/https?:\/\/[^\s"'`)]+/g, "<url>");
}

/**
 * A fleet agent's or the keeper's key: `NAMETAG_KEY_<LABEL>` if set (the server, which holds only these
 * keys and never the deployer key), else derived from the deployer key (keys.ts). Never printed.
 */
export function fleetKey(label: string): Hex {
  const v = process.env[`NAMETAG_KEY_${label.toUpperCase().replace(/-/g, "_")}`];
  if (v) return (v.startsWith("0x") ? v : `0x${v}`) as Hex;
  return agentKey(deployerKey(), label);
}
