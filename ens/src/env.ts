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

/** No transaction from this repo pays more than this per gas (AGENTS.md: hard limits in code). */
export const MAX_GAS_PRICE = 2_000_000_000n; // 2 gwei

/**
 * EIP-1559 fees cut to the ceiling: the tip leaves room for the base fee, and `maxFeePerGas` is at most
 * the cap. If the base fee alone is above the cap, nothing is sent: it would sit unmined.
 */
export function cappedFees(baseFee: bigint, priorityFee: bigint, maxFee: bigint, cap = MAX_GAS_PRICE) {
  if (baseFee > cap) throw new Error(`base fee ${baseFee} wei is above the ceiling ${cap}; not sending`);
  const maxPriorityFeePerGas = priorityFee < cap - baseFee ? priorityFee : cap - baseFee;
  return { maxFeePerGas: maxFee < cap ? maxFee : cap, maxPriorityFeePerGas };
}

type Prepared = { gasPrice?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint };
type HookClient = { request: (a: { method: "eth_getBlockByNumber"; params: ["latest", false] }) => Promise<{ baseFeePerGas?: Hex | null }> };

/** Applied to every transaction this repo signs, after viem or the node has filled in its fees. */
export async function capFees<T extends Prepared>(request: T, { client }: { client: HookClient }): Promise<T> {
  if (typeof request.gasPrice === "bigint" && request.gasPrice > MAX_GAS_PRICE) throw new Error(`gas price ${request.gasPrice} wei is above the ceiling ${MAX_GAS_PRICE}; not sending`);
  if (typeof request.maxFeePerGas !== "bigint" || request.maxFeePerGas <= MAX_GAS_PRICE) return request;
  const block = await client.request({ method: "eth_getBlockByNumber", params: ["latest", false] });
  if (!block.baseFeePerGas) throw new Error("no base fee in the latest block; not sending");
  return { ...request, ...cappedFees(BigInt(block.baseFeePerGas), request.maxPriorityFeePerGas ?? 0n, request.maxFeePerGas) };
}

/**
 * Sepolia with the ENS contract addresses ensjs needs, and a hook that viem runs on every transaction a
 * wallet client prepares (ensjs writes included), after the fees are filled in, so the ceiling holds
 * whether the node or viem chose them.
 */
const ensSepolia = addEnsContracts(sepolia);
export const chain = { ...ensSepolia, prepareTransactionRequest: [capFees, { runAt: ["afterFillParameters"] }] } as unknown as typeof ensSepolia;

/** RPC_URL from .env if set, else the public endpoint in the deployments file. Never printed. */
export function rpcUrl(): string {
  return process.env.RPC_URL || readDeployments().publicRpc;
}

/**
 * CCIP-Read (EIP-3668) is off: a name's resolver could otherwise make this process fetch any URL it names, from
 * inside the server (a visitor can look up any name). Every name this project reads is on chain; SPEC section 5
 * already says off-chain names cannot be checked, and the hook cannot follow an off-chain lookup either.
 */
export const publicClient = createPublicClient({ chain, transport: http(rpcUrl()), ccipRead: false });

/** The deployer signs every ENS write. Its key comes only from .env and is never printed. */
export function deployerKey(): Hex {
  const key = process.env.DEPLOYER_PRIVATE_KEY;
  if (!key) throw new Error("DEPLOYER_PRIVATE_KEY is not set in .env");
  return (key.startsWith("0x") ? key : `0x${key}`) as Hex;
}

export function walletFor(key: Hex) {
  return createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(rpcUrl()), ccipRead: false });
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
