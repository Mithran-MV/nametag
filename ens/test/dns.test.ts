import { test } from "node:test";
import assert from "node:assert/strict";

import { dnsEncode } from "../src/dns.ts";

// The same vectors the hook's DnsName library is tested with (test/DnsName.t.sol).
test("DNS-encodes names", () => {
  assert.equal(dnsEncode("eth"), "0x0365746800");
  assert.equal(dnsEncode("nametag.eth"), "0x076e616d657461670365746800");
  assert.equal(dnsEncode("fresh.nametag.eth"), "0x056672657368076e616d657461670365746800");
});

test("rejects empty labels", () => {
  assert.throws(() => dnsEncode("a..eth"));
});
