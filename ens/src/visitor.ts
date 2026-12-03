import { concat, getAddress, keccak256, stringToHex, type Address } from "viem";

/**
 * A visitor's name (ADR-0006), the parts the page, its server and the keeper must agree on: the roles the
 * visitor gets on the resolver the page creates for it, that resolver's CREATE2 salt, and the message a
 * visitor signs to claim a name. Pure; no keys, no network.
 */

/** Every regular and admin role of a PermissionedResolver: one bit per 4-bit nybble (docs/notes/ensv2-writes.md). */
export const ALL_ROLES = BigInt(`0x${"1".repeat(64)}`);
/** PermissionedResolver role to upgrade the proxy, and its admin role (the same bit, 128 higher). */
export const ROLE_UPGRADE = 1n << 124n;
/**
 * What the visitor holds on its own resolver: every role except upgrade and the admin of upgrade. Nobody holds
 * those, so the resolver stays the ENS implementation the page deployed it with, and a keeper write to it costs
 * what a PermissionedResolver `setText` costs.
 */
export const VISITOR_ROLES = ALL_ROLES & ~(ROLE_UPGRADE | (ROLE_UPGRADE << 128n));
/** PermissionedResolver role for `setText`; held at the root, it covers every key of this one name. */
export const ROLE_SET_TEXT = 1n << 4n;
/** What the visitor holds on its subname token: set its resolver and subregistry, plus their admin roles. */
export const SUBNAME_ROLES = (1n << 24n) | (1n << 20n) | (((1n << 24n) | (1n << 20n)) << 128n);

/** CREATE2 salt for the visitor's resolver: one per label and visitor, so a retry finds the one it made. */
export function visitorSalt(label: string, visitor: Address): bigint {
  return BigInt(keccak256(concat([stringToHex(`nametag/visitor/${label}`), visitor])));
}

/** How long a claim signature is good for. */
export const CLAIM_SIGNATURE_TTL_MS = 10 * 60_000;

/** The message a visitor's wallet signs to claim `name`: it proves the address is the visitor's and sends nothing. */
export function claimMessage(name: string, visitor: Address, chainId: number, expires: string): string {
  return [`Claim ${name} on Nametag for ${getAddress(visitor)}.`, "This signature sends no transaction and costs nothing.", `Chain: ${chainId}`, `Expires: ${expires}`].join("\n");
}
