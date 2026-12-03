/**
 * Checks deployments/sepolia.json against the chain: the RPC serves the file's chain, every contract
 * address in it has code, and the Nametag pool is initialized. Account addresses (keys ending in
 * `account` or `owner`, and `nametag.accounts.*`) are skipped.
 *
 * Run it after a deploy. Deploy.s.sol writes the file from its local simulation, before its transactions
 * are mined, so a broadcast that stops partway leaves addresses with no code; this check catches that.
 * It needs no key: with no RPC_URL it uses the public RPC named in the deployments file.
 *
 * Usage: npm run check:deployments
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseAbi, type Address, type Hex } from "viem";

import { publicClient, redact } from "./env.ts";

const file = fileURLToPath(new URL("../../deployments/sepolia.json", import.meta.url));
const ACCOUNT = /(^|\.)(account|owner)$|^nametag\.accounts\./;
const stateViewAbi = parseAbi(["function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)"]);

/** Every address-shaped string in the file, with its dotted path. */
export function contractAddresses(json: unknown, path: string[] = []): [string, Address][] {
  if (typeof json === "string") {
    const where = path.join(".");
    return /^0x[0-9a-fA-F]{40}$/.test(json) && !ACCOUNT.test(where) ? [[where, json as Address]] : [];
  }
  if (json && typeof json === "object") {
    return Object.entries(json).flatMap(([k, v]) => contractAddresses(v, [...path, k]));
  }
  return [];
}

async function main() {
  const d = JSON.parse(readFileSync(file, "utf8"));
  const failures: string[] = [];

  const chainId = await publicClient.getChainId();
  if (chainId !== d.chainId) failures.push(`RPC chain ${chainId} is not the file's chain ${d.chainId}`);

  const list = contractAddresses(d);
  const codes = await Promise.all(list.map(([, a]) => publicClient.getCode({ address: a })));
  list.forEach(([where, a], i) => {
    if (!codes[i] || codes[i] === "0x") failures.push(`${where} ${a} has no code`);
  });

  const pool = d.nametag?.pool;
  if (pool) {
    const [sqrtPriceX96] = await publicClient.readContract({ address: d.uniswap.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [pool.poolId as Hex] });
    if (sqrtPriceX96 === 0n) failures.push(`pool ${pool.poolId} is not initialized`);
  }

  console.log(`check-deployments: ${list.length} contract addresses on chain ${chainId}, ${failures.length} error(s).`);
  for (const f of failures) console.log(`  ${f}`);
  if (failures.length) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(redact(err));
    process.exit(1);
  });
}
