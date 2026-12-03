import { decodeAbiParameters, encodeFunctionData, getAddress, namehash, parseAbi, zeroAddress, type Address, type Hex } from "viem";

import { universalResolverAbi } from "./abis.ts";
import { readDeployments } from "./deployments.ts";
import { dnsEncode } from "./dns.ts";
import { publicClient } from "./env.ts";

/**
 * Record reads through the ENS Universal Resolver, the same path the hook's `enroll` uses. An ENSv2
 * PermissionedResolver answers only through `resolve(name, data)`: a direct `text(node, key)` reverts.
 * A name or record that does not resolve reads as empty.
 */
const recordAbi = parseAbi([
  "function addr(bytes32 node) view returns (address)",
  "function text(bytes32 node, string key) view returns (string)",
]);

const universalResolver = readDeployments().ens.universalResolver;

async function resolve(name: string, data: Hex): Promise<Hex | undefined> {
  try {
    const [result] = await publicClient.readContract({ address: universalResolver, abi: universalResolverAbi, functionName: "resolve", args: [dnsEncode(name), data] });
    return result;
  } catch {
    return undefined;
  }
}

export async function resolveAddr(name: string): Promise<Address | undefined> {
  const r = await resolve(name, encodeFunctionData({ abi: recordAbi, functionName: "addr", args: [namehash(name)] }));
  if (!r || r === "0x") return undefined;
  const [a] = decodeAbiParameters([{ type: "address" }], r);
  return a === zeroAddress ? undefined : getAddress(a);
}

export async function resolveText(name: string, key: string): Promise<string> {
  const r = await resolve(name, encodeFunctionData({ abi: recordAbi, functionName: "text", args: [namehash(name), key] }));
  if (!r || r === "0x") return "";
  return decodeAbiParameters([{ type: "string" }], r)[0];
}
