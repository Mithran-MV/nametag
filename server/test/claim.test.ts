import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { concat, decodeFunctionData, getAddress, keccak256, parseAbi, stringToHex, type Hex } from "viem";

import { claimMessage } from "../../ens/src/visitor.ts";
import { ALL_ROLES, claimRules, parseLabel, ROLE_SET_TEXT, visitorResolverInit, visitorSalt } from "../src/claim.ts";
import { Limits } from "../src/limits.ts";

const VISITOR = "0x00000000000000000000000000000000000000aa" as const;
const KEEPER = "0x00000000000000000000000000000000000000bb" as const;
const FLEET = ["steady", "sniper", "steady-2"];

test("a visitor label is 3 to 24 of a-z, 0-9 and -, with no hyphen at either end", () => {
  assert.equal(parseLabel("alice", FLEET), "alice");
  assert.equal(parseLabel("  Agent-007 ", FLEET), "agent-007", "trimmed and lowercased");
  assert.equal(parseLabel("abc", FLEET), "abc");
  assert.equal(parseLabel("a".repeat(24), FLEET), "a".repeat(24));
  for (const bad of ["ab", "a".repeat(25), "-alice", "alice-", "al--ice", "alice.eth", "al ice", "ælice", "alice_1", "", "👋abc"]) {
    assert.throws(() => parseLabel(bad, FLEET), /label/, bad);
  }
  assert.throws(() => parseLabel(42, FLEET), /label/);
});

test("our own labels are reserved: the fleet, its clones and the service names", () => {
  for (const ours of ["steady", "sniper", "steady-2", "steady-3", "sniper-9", "anon", "mover", "keeper", "faucet", "nametag", "mcp", "api", "www"]) {
    assert.throws(() => parseLabel(ours, FLEET), /reserved/, ours);
  }
  assert.equal(parseLabel("steadyfan", FLEET), "steadyfan", "only exact labels and numbered clones are reserved");
});

test("claim limits: one per address per 30 days, two per IP per day, 30 a day in all", () => {
  let t = 0;
  const l = new Limits(join(mkdtempSync(join(tmpdir(), "nametag-claim-")), "limits.json"), () => t);
  l.take(claimRules("1.1.1.1", VISITOR));
  assert.throws(() => l.take(claimRules("2.2.2.2", VISITOR)), /claim:address/, "the same address from another IP");
  l.take(claimRules("1.1.1.1", "0x00000000000000000000000000000000000000ab"));
  assert.throws(() => l.take(claimRules("1.1.1.1", "0x00000000000000000000000000000000000000ac")), /claim:ip/);
  t += 24 * 3_600_000 + 1;
  assert.throws(() => l.take(claimRules("3.3.3.3", VISITOR)), /claim:address/, "a day later the address is still capped");
  t += 30 * 24 * 3_600_000;
  l.take(claimRules("3.3.3.3", VISITOR));
  let n = 0;
  const fresh = new Limits(join(mkdtempSync(join(tmpdir(), "nametag-claim-")), "limits.json"), () => 0);
  for (let i = 0; i < 30; i++) fresh.take(claimRules(`10.0.0.${i}`, `0x${(i + 1).toString(16).padStart(40, "0")}`)), n++;
  assert.equal(n, 30);
  assert.throws(() => fresh.take(claimRules("10.0.1.1", `0x${"ff".repeat(20)}`)), /claim:all/);
});

test("an address stays capped for 30 days, across other saves and a restart", () => {
  let t = 0;
  const file = join(mkdtempSync(join(tmpdir(), "nametag-claim-")), "limits.json");
  new Limits(file, () => t).take(claimRules("1.1.1.1", VISITOR));
  t = 8 * 24 * 3_600_000;
  new Limits(file, () => t).take(claimRules("2.2.2.2", "0x00000000000000000000000000000000000000ab")); // saves the file again
  t = 20 * 24 * 3_600_000;
  assert.throws(() => new Limits(file, () => t).take(claimRules("3.3.3.3", VISITOR)), /claim:address/, "day 20: still capped");
});

test("the visitor's resolver gives the visitor every role but upgrade, and the keeper only setText", () => {
  const init = visitorResolverInit("alice.nametag.eth", VISITOR, KEEPER, { poolId: "0x01", hook: "0x0000000000000000000000000000000000000002", ntUSD: "0x0000000000000000000000000000000000000003", chainId: 11155111 });
  const { functionName, args } = decodeFunctionData({ abi: parseAbi(["function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)"]), data: init });
  assert.equal(functionName, "initialize");
  const [grants, calls] = args;
  assert.deepEqual(grants, [
    // every nybble 1 except bit 124 (ROLE_UPGRADE) and bit 252 (its admin): the resolver cannot be upgraded
    { account: getAddress(VISITOR), roleBitmap: BigInt("0x0111111111111111111111111111111101111111111111111111111111111111") },
    { account: getAddress(KEEPER), roleBitmap: 16n },
  ]);
  assert.equal(ALL_ROLES, BigInt(`0x${"1".repeat(64)}`));
  assert.equal(ROLE_SET_TEXT, 16n);

  const setters = parseAbi(["function setAddress(bytes name, uint256 coinType, bytes addressBytes)", "function setText(bytes name, string key, string value)"]);
  const decoded = calls.map((c: Hex) => decodeFunctionData({ abi: setters, data: c }));
  const dns = "0x05616c696365076e616d6574616703657468" + "00"; // \x05alice\x07nametag\x03eth\x00
  assert.deepEqual(decoded[0], { functionName: "setAddress", args: [dns, 60n, VISITOR] });
  const texts = Object.fromEntries(decoded.slice(1).map((x) => [x.args[1], x.args[2]]));
  assert.deepEqual(decoded.slice(1).map((x) => x.args[0]), [dns, dns, dns]);
  assert.deepEqual(JSON.parse(texts["agent-context"] as string), { role: "visitor", kind: "visitor agent", pool: "0x01", hook: "0x0000000000000000000000000000000000000002" });
  assert.equal(texts["agent-endpoint[mcp]"], "https://nametag.hacklabs.in/mcp");
  // ERC-7930: version 0001, chain type 0000 (EVM), chain ref length 03, aa36a7 (11155111), address length 14
  assert.equal(texts["payment-preference"], "0x0001000003aa36a7140000000000000000000000000000000000000003");
});

test("the resolver salt is abi.encodePacked(\"nametag/visitor/\", label, visitor), as in the fork test", () => {
  const packed = concat([stringToHex("nametag/visitor/alice"), VISITOR]);
  assert.equal(packed, "0x6e616d657461672f76697369746f722f616c69636500000000000000000000000000000000000000aa");
  assert.equal(visitorSalt("alice", VISITOR), BigInt(keccak256(packed)));
  assert.notEqual(visitorSalt("alice", VISITOR), visitorSalt("alice", KEEPER), "another visitor gets another resolver");
});

test("the claim message names the name, the checksummed address, the chain and the expiry", () => {
  assert.equal(
    claimMessage("alice.nametag.eth", "0x89e9a5f0aff81f2a4f780a7d29256802863a1ee1", 11155111, "2026-12-04T05:00:00.000Z"),
    "Claim alice.nametag.eth on Nametag for 0x89e9A5f0AfF81f2A4F780A7D29256802863a1eE1.\nThis signature sends no transaction and costs nothing.\nChain: 11155111\nExpires: 2026-12-04T05:00:00.000Z",
  );
});
