import { test } from "node:test";
import assert from "node:assert/strict";

import { erc7930, registrationKey } from "../src/interop.ts";

// ENSIP-25 (https://docs.ens.domains/ensip/25) gives this example for the mainnet ERC-8004 Identity Registry.
test("encodes the ENSIP-25 mainnet example exactly", () => {
  assert.equal(
    erc7930(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"),
    "0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432",
  );
});

test("encodes a multi-byte chain id (Sepolia, 0xaa36a7)", () => {
  assert.equal(
    erc7930(11155111, "0x8004A818BFB912233c491871b3d84c89A494BD9e"),
    "0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e",
  );
});

test("builds the ENSIP-25 record key", () => {
  assert.equal(
    registrationKey(11155111, "0x8004A818BFB912233c491871b3d84c89A494BD9e", 42n),
    "agent-registration[0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e][42]",
  );
});
