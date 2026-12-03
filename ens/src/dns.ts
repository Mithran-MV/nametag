import { stringToBytes, toHex, type Hex } from "viem";

/** DNS wire encoding of an ENS name (length-prefixed labels, then a zero byte), as the Universal Resolver takes it. */
export function dnsEncode(name: string): Hex {
  const out: number[] = [];
  for (const label of name.split(".")) {
    const bytes = stringToBytes(label);
    if (bytes.length === 0 || bytes.length > 255) throw new Error(`bad label in ${name}`);
    out.push(bytes.length, ...bytes);
  }
  out.push(0);
  return toHex(new Uint8Array(out));
}
