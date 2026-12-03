import {
  BaseError,
  ContractFunctionRevertedError,
  decodeAbiParameters,
  encodeFunctionData,
  getAddress,
  namehash,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { universalResolverAbi } from "./abis.ts";
import { readDeployments } from "./deployments.ts";
import { dnsEncode } from "./dns.ts";
import { publicClient } from "./env.ts";

/**
 * Record reads through the ENS Universal Resolver, the same path the hook's `enroll` uses. An ENSv2
 * PermissionedResolver answers only through `resolve(name, data)`: a direct `text(node, key)` reverts.
 * A name that does not resolve (the Universal Resolver reverts) reads as empty. Any other failure, such
 * as an RPC error, is thrown: an unknown record is never read as an empty one.
 */
const recordAbi = parseAbi([
  "function addr(bytes32 node) view returns (address)",
  "function text(bytes32 node, string key) view returns (string)",
]);

const universalResolver = readDeployments().ens.universalResolver;

type Reader = Pick<PublicClient, "readContract">;

async function resolve(name: string, data: Hex, client: Reader): Promise<Hex | undefined> {
  try {
    const [result] = await client.readContract({ address: universalResolver, abi: universalResolverAbi, functionName: "resolve", args: [dnsEncode(name), data] });
    return result;
  } catch (e) {
    if (e instanceof BaseError && e.walk((c) => c instanceof ContractFunctionRevertedError)) return undefined;
    throw e;
  }
}

export async function resolveAddr(name: string, client: Reader = publicClient): Promise<Address | undefined> {
  const r = await resolve(name, encodeFunctionData({ abi: recordAbi, functionName: "addr", args: [namehash(name)] }), client);
  if (!r || r === "0x") return undefined;
  const [a] = decodeAbiParameters([{ type: "address" }], r);
  return a === zeroAddress ? undefined : getAddress(a);
}

/**
 * Reads `read()` until it returns `want`, at most `tries` times, `waitMs` apart. Right after a receipt, a
 * load-balanced RPC can answer from a node that is a block behind, so one stale read is not a failed write.
 * True once it matches.
 */
export async function readsBack(
  read: () => Promise<string>,
  want: string,
  tries = 5,
  waitMs = 3_000,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if ((await read()) === want) return true;
    if (i < tries - 1) await sleep(waitMs);
  }
  return false;
}

export async function resolveText(name: string, key: string, client: Reader = publicClient): Promise<string> {
  const r = await resolve(name, encodeFunctionData({ abi: recordAbi, functionName: "text", args: [namehash(name), key] }), client);
  if (!r || r === "0x") return "";
  return decodeAbiParameters([{ type: "string" }], r)[0];
}
