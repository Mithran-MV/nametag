import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { addEnsContracts } from "@ensdomains/ensjs";

import { readDeployments } from "./deployments.ts";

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
