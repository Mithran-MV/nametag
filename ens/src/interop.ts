import { getAddress, toHex, type Address, type Hex } from "viem";

/**
 * ERC-7930 interoperable address for an EVM account:
 * version 0x0001 | chain type 0x0000 (eip155) | chain ref length | chain ref (big-endian) | address length | address.
 * Lowercase hex, as ENSIP-25 writes it.
 */
export function erc7930(chainId: number, address: Address): Hex {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`bad chain id ${chainId}`);
  const ref = toHex(BigInt(chainId)).slice(2);
  const refHex = ref.length % 2 ? `0${ref}` : ref;
  const addr = getAddress(address).slice(2).toLowerCase();
  const byte = (n: number) => n.toString(16).padStart(2, "0");
  return `0x00010000${byte(refHex.length / 2)}${refHex}${byte(addr.length / 2)}${addr}` as Hex;
}

/** The ENSIP-25 text record key that links an ENS name to an ERC-8004 agent. Its value is "1". */
export function registrationKey(chainId: number, registry: Address, agentId: bigint): string {
  return `agent-registration[${erc7930(chainId, registry)}][${agentId}]`;
}
