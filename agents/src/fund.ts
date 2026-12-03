/**
 * Funds the fleet from the deployer (SPEC section 3, agents/): Sepolia ETH for gas, and the test tokens
 * each agent trades. The live server's faucet wallet gets Sepolia ETH only (ADR-0005: at most
 * 0.3 Sepolia ETH in all to the server's wallets); it hands out test tokens through each token's
 * own mint. Idempotent: it tops an account up to its target only when it is below half of it,
 * and stops if the deployer has a transaction pending. Records the accounts with no identity (mover,
 * anon) in the deployments file.
 *
 * Usage: npm run fleet:fund
 */
import { parseEther, type Address, type Hash } from "viem";

import { writeDeployments } from "../../ens/src/deployments.ts";
import { deployerKey, fleetKey, publicClient, redact, walletFor } from "../../ens/src/env.ts";
import { holdKey } from "../../ens/src/lock.ts";
import { d, fmt, MAX_GAS_PRICE, pool, tokenAbi } from "./pool.ts";

const GAS_TARGET = parseEther("0.01");
// Token targets in base units: ntUSD has 6 decimals, ntETH 18. `gas` overrides GAS_TARGET (wei).
const TARGETS: Record<string, { usd: bigint; eth: bigint; gas?: bigint }> = {
  steady: { usd: 20_000_000_000n, eth: 10_000_000_000_000_000_000n }, // 20,000 ntUSD, 10 ntETH
  sniper: { usd: 20_000_000_000n, eth: 10_000_000_000_000_000_000n }, // 20,000 ntUSD, 10 ntETH
  mover: { usd: 1_000_000_000_000n, eth: 500_000_000_000_000_000_000n }, // 1,000,000 ntUSD, 500 ntETH
  anon: { usd: 10_000_000_000n, eth: 5_000_000_000_000_000_000n }, // 10,000 ntUSD, 5 ntETH
  "steady-2": { usd: 2_000_000_000n, eth: 1_000_000_000_000_000_000n }, // 2,000 ntUSD, 1 ntETH: the slow clone
  faucet: { usd: 0n, eth: 0n, gas: parseEther("0.2") }, // gas only: drips and mint calls
};

const deployer = walletFor(deployerKey());

async function mined(what: string, hash: Hash) {
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${what} reverted: ${hash}`);
  console.log(`  ${what}: ${hash} (block ${r.blockNumber})`);
}

async function topUpToken(token: Address, symbol: string, decimals: number, to: Address, target: bigint) {
  const have = await publicClient.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [to] });
  if (have * 2n >= target) return;
  const amount = target - have;
  await mined(`send ${fmt(amount, decimals)} ${symbol}`, await deployer.writeContract({ address: token, abi: tokenAbi, functionName: "transfer", args: [to, amount], maxFeePerGas: MAX_GAS_PRICE }));
}

async function main() {
  holdKey("deployer");
  const me = deployer.account.address;
  const [latest, pending] = await Promise.all([
    publicClient.getTransactionCount({ address: me, blockTag: "latest" }),
    publicClient.getTransactionCount({ address: me, blockTag: "pending" }),
  ]);
  if (latest !== pending) throw new Error(`deployer has ${pending - latest} transaction(s) pending; rerun once they are mined`);

  const accounts: Record<string, Address> = {};
  for (const [label, t] of Object.entries(TARGETS)) {
    const account = walletFor(fleetKey(label)).account.address;
    const known = d.nametag?.agents?.[label]?.account ?? d.nametag?.accounts?.[label];
    if (known && known !== account) throw new Error(`${label}: derived account ${account} is not the one in the deployments file`);
    console.log(`${label} ${account}`);
    const gas = t.gas ?? GAS_TARGET;
    const has = await publicClient.getBalance({ address: account });
    if (has * 2n < gas) {
      await mined(`send ${fmt(gas - has, 18)} Sepolia ETH for gas`, await deployer.sendTransaction({ to: account, value: gas - has, maxFeePerGas: MAX_GAS_PRICE }));
    }
    await topUpToken(pool.ntUSD, "ntUSD", 6, account, t.usd);
    await topUpToken(pool.ntETH, "ntETH", 18, account, t.eth);
    if (!known) accounts[label] = account;
  }
  d.nametag!.accounts = { ...(d.nametag!.accounts ?? {}), ...accounts };
  writeDeployments(d);
  console.log(`deployer has ${fmt(await publicClient.getBalance({ address: me }), 18)} Sepolia ETH left`);
}

main().catch((err) => {
  console.error(redact(err));
  process.exit(1);
});
