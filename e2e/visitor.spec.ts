import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";
import { createPublicClient, createWalletClient, http, namehash, parseEventLogs, type Hash, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

import { hookAbi } from "../agents/src/abi.ts";

const deployments = JSON.parse(readFileSync(new URL("../deployments/sepolia.json", import.meta.url), "utf8")) as { publicRpc: string };
const chain = createPublicClient({ chain: sepolia, transport: http(deployments.publicRpc) });

/** Finds the Etherscan link the page shows and checks that transaction on Sepolia itself. */
async function landed(page: Page, scope: string): Promise<Hash> {
  const href = await page.locator(scope).locator('a[href*="/tx/0x"]').first().getAttribute("href");
  const hash = href!.split("/tx/")[1] as Hash;
  const receipt = await chain.getTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");
  return hash;
}

test.describe.configure({ mode: "serial" });

test("a visitor with no wallet sees the feed and the refusal, and a demo swap lands on Sepolia", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every swap wears a name tag.");
  await expect(page.locator(".lp-events li").first()).toBeVisible();
  await expect(page.getByText(/reverts with AgentBlocked/)).toBeVisible();
  expect(await page.evaluate(() => "ethereum" in window)).toBe(false);

  await page.getByRole("button", { name: "Swap with no name" }).click();
  const receipt = page.locator(".receipt");
  await expect(receipt.getByText(/paid 1\.00% to the pool's LPs/)).toBeVisible({ timeout: 150_000 });
  const hash = await landed(page, ".receipt");
  console.log(`demo swap ${hash}`);
});

test("a visitor with their own wallet gets test tokens, swaps anonymously, then claims a name, enrolls it and swaps under it", async ({ page }) => {
  test.setTimeout(900_000);
  // A throwaway key, made for this run and never stored: the page sees it as an injected EIP-1193 wallet.
  const account = privateKeyToAccount(generatePrivateKey());
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(deployments.publicRpc) });
  await page.exposeFunction("__walletRpc", async (method: string, params: unknown[] = []) => {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [account.address];
      case "eth_chainId":
        return `0x${sepolia.id.toString(16)}`;
      case "wallet_switchEthereumChain":
        return null;
      case "personal_sign": // the name claim's signature: [message as hex, address]
        return account.signMessage({ message: { raw: params[0] as Hex } });
      case "eth_sendTransaction": {
        const tx = params[0] as { to: Hex; data?: Hex; value?: Hex; gas?: Hex };
        return wallet.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : undefined, gas: tx.gas ? BigInt(tx.gas) : undefined });
      }
      default:
        return chain.request({ method: method as never, params: params as never });
    }
  });
  await page.addInitScript(() => {
    const rpc = (window as unknown as { __walletRpc: (m: string, p?: unknown[]) => Promise<unknown> }).__walletRpc;
    (window as unknown as { ethereum: unknown }).ethereum = {
      request: ({ method, params }: { method: string; params?: unknown[] }) => rpc(method, params),
      on: () => {},
      removeListener: () => {},
    };
  });

  // The app at /app: one injected wallet (no EIP-6963 announcement) connects without a picker.
  await page.goto("/app");
  await page.locator(".app-bar").getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.locator(".wallet-chip")).toContainText(account.address.slice(0, 6));

  // A new wallet holds nothing, so the swap card's one button offers the faucet first.
  await page.getByRole("button", { name: "Get free test tokens" }).click();
  await expect(page.locator(".job-steps").getByText("Done.")).toBeVisible({ timeout: 180_000 });
  await expect(page.locator(".job-step.is-ok").filter({ hasText: /gas drip 0\.003 Sepolia ETH/ })).toBeVisible();

  await page.getByRole("button", { name: "Swap 100 ntUSD for ntETH" }).click();
  const result = page.locator(".own-result");
  await expect(result.getByText(/priced you as anonymous and charged 1\.00%/)).toBeVisible({ timeout: 180_000 });
  const hash = await landed(page, ".own-result");
  const tx = await chain.getTransaction({ hash });
  expect(tx.from.toLowerCase()).toBe(account.address.toLowerCase());
  console.log(`visitor ${account.address} swap ${hash}`);

  // A name of its own: the page creates it on the visitor's own resolver; the wallet registers it with
  // ERC-8004, links the two, enrolls and swaps under it. The hook then prices the visitor by its own record.
  const label = `e2e-${account.address.slice(2, 10).toLowerCase()}`;
  const name = `${label}.nametag.eth`;
  await page.locator(".app-tabs").getByRole("link", { name: "Name tag" }).click();
  await page.getByPlaceholder("your-agent").fill(label);
  await expect(page.getByText(`${name} is free.`)).toBeVisible();
  await page.getByRole("button", { name: `Claim ${name}` }).click();
  await expect(page.getByText(/^Yours:/)).toBeVisible({ timeout: 240_000 });
  await page.getByRole("button", { name: "Register in ERC-8004" }).click();
  await expect(page.getByText(/^Registered as agent \d+\.$/)).toBeVisible({ timeout: 180_000 });
  await page.getByRole("button", { name: "Link the name" }).click();
  await expect(page.getByText("Linked.", { exact: true })).toBeVisible({ timeout: 180_000 });
  await page.getByRole("button", { name: `Enroll ${name}` }).click();
  await expect(page.getByText("Enrolled.", { exact: true })).toBeVisible({ timeout: 180_000 });
  await page.getByRole("button", { name: `Swap 100 ntUSD as ${name}` }).click();
  const named = page.locator(".own-name .own-result");
  await expect(named.getByText(`The hook priced ${name} at the probation tier and charged 0.30%`, { exact: false })).toBeVisible({ timeout: 180_000 });
  const namedHash = await landed(page, ".own-name .own-result");
  const receipt = await chain.getTransactionReceipt({ hash: namedHash });
  const [priced] = parseEventLogs({ abi: hookAbi, eventName: "SwapPriced", logs: receipt.logs });
  expect(priced.args.node).toBe(namehash(name));
  expect(priced.args.fee).toBe(3000);
  expect((await chain.getTransaction({ hash: namedHash })).from.toLowerCase()).toBe(account.address.toLowerCase());
  console.log(`visitor ${name} swap ${namedHash}`);
});
