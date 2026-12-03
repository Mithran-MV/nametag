import assert from "node:assert/strict";
import { test } from "node:test";

import { contractAddresses } from "../src/check-deployments.ts";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

test("contract addresses skip accounts and owners, keep contracts and list entries", () => {
  const d = {
    chainId: 11155111,
    uniswap: { poolManager: A(1), universalRouters: [A(2), A(3)] },
    nametag: {
      parent: { name: "x.eth", owner: A(4), resolver: A(5) },
      agents: { steady: { account: A(6), agentId: 7 } },
      pool: { hook: A(8), poolId: `0x${"ab".repeat(32)}` },
      keeper: { account: A(9) },
      accounts: { mover: A(10) },
    },
  };
  assert.deepEqual(contractAddresses(d), [
    ["uniswap.poolManager", A(1)],
    ["uniswap.universalRouters.0", A(2)],
    ["uniswap.universalRouters.1", A(3)],
    ["nametag.parent.resolver", A(5)],
    ["nametag.pool.hook", A(8)],
  ]);
});
