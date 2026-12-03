import { encodeFunctionData, parseAbi, type Address, type Hex } from "viem";

import { dnsEncode } from "../../ens/src/dns.ts";
import { erc7930 } from "../../ens/src/interop.ts";
import { ROLE_SET_TEXT, VISITOR_ROLES } from "../../ens/src/visitor.ts";
import { HttpError } from "./http.ts";
import type { Rule } from "./limits.ts";

/**
 * A visitor's name (ADR-0006): `<label>.<parent>` on a PermissionedResolver of its own, deployed by the page's
 * wallet with every role but upgrade granted to the visitor and `setText` to the keeper, its first records
 * seeded in the same call. Pure helpers here; the runner sends the two transactions (server/src/runner.ts).
 */

export { ALL_ROLES, ROLE_SET_TEXT, SUBNAME_ROLES, VISITOR_ROLES, visitorSalt } from "../../ens/src/visitor.ts";
export const MCP_URL = "https://nametag.hacklabs.in/mcp";

const DAY = 24 * 3_600_000;
export const claimRules = (ip: string, to: Address): Rule[] => [
  { bucket: "claim:all", key: "all", max: 30, windowMs: DAY },
  { bucket: "claim:ip", key: ip, max: 2, windowMs: DAY },
  { bucket: "claim:address", key: to.toLowerCase(), max: 1, windowMs: 30 * DAY },
];

/** Service names and the fleet's roles; numbered clones of a fleet label are reserved too. */
const RESERVED = ["nametag", "keeper", "faucet", "anon", "mover", "steady", "sniper", "admin", "root", "www", "mcp", "api", "app", "page", "server", "registrar", "deployer"];

/** A visitor label: 3 to 24 of a-z, 0-9 and -, no hyphen at either end and no `--` (ENSIP-15 keeps those for punycode). */
export function parseLabel(input: unknown, fleet: Iterable<string>): string {
  if (typeof input !== "string") throw new HttpError(400, "label must be a string");
  const label = input.trim().toLowerCase();
  if (!/^[a-z0-9-]{3,24}$/.test(label)) throw new HttpError(400, "label must be 3 to 24 characters: a-z, 0-9 and -");
  if (label.startsWith("-") || label.endsWith("-") || label.includes("--")) throw new HttpError(400, "label cannot start or end with - or hold --");
  const ours = new Set([...RESERVED, ...fleet]);
  const base = label.replace(/-[0-9]+$/, "");
  if (ours.has(label) || ours.has(base)) throw new HttpError(400, `the label ${label} is reserved for the demo's own names`);
  return label;
}

const resolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function setText(bytes name, string key, string value)",
]);

/** The visitor's records, set when its resolver is created (SPEC section 4); the ENSIP-25 link is the visitor's to write. */
export function visitorResolverInit(
  name: string,
  visitor: Address,
  keeper: Address,
  p: { poolId: Hex; hook: Address; ntUSD: Address; chainId: number },
): Hex {
  const dns = dnsEncode(name);
  const text = (key: string, value: string) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns, key, value] });
  const calls = [
    encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dns, 60n, visitor] }),
    text("agent-context", JSON.stringify({ role: "visitor", kind: "visitor agent", pool: p.poolId, hook: p.hook })),
    text("agent-endpoint[mcp]", MCP_URL),
    text("payment-preference", erc7930(p.chainId, p.ntUSD)),
  ];
  const grants = [
    { account: visitor, roleBitmap: VISITOR_ROLES },
    { account: keeper, roleBitmap: ROLE_SET_TEXT },
  ];
  return encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [grants, calls] });
}
