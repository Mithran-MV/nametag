import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";
import { createPublicClient, createWalletClient, http, type Hash, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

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
  await expect(page.locator("table.feed tbody tr").first()).toBeVisible();
  await expect(page.getByText(/reverts with AgentBlocked/)).toBeVisible();
  expect(await page.evaluate(() => "ethereum" in window)).toBe(false);

  await page.getByRole("button", { name: "Swap with no name" }).click();
  const receipt = page.locator(".receipt");
  await expect(receipt.getByText(/paid 1\.00% to the pool's LPs/)).toBeVisible({ timeout: 150_000 });
  const hash = await landed(page, ".receipt");
  console.log(`demo swap ${hash}`);
});

test("a visitor with their own wallet gets test tokens and swaps anonymously, paying the anonymous fee to LPs", async ({ page }) => {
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

  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByText(account.address)).toBeVisible();

  await page.getByRole("button", { name: "Get test tokens" }).click();
  await expect(page.locator(".job-steps").getByText("Done.")).toBeVisible({ timeout: 180_000 });
  await expect(page.locator(".job-steps").getByText(/gas drip 0\.003 Sepolia ETH: ok/)).toBeVisible();

  await page.getByRole("button", { name: "Swap 100 ntUSD for ntETH" }).click();
  const result = page.locator(".own-result");
  await expect(result.getByText(/priced you as anonymous and charged 1\.00%/)).toBeVisible({ timeout: 180_000 });
  const hash = await landed(page, ".own-result");
  const tx = await chain.getTransaction({ hash });
  expect(tx.from.toLowerCase()).toBe(account.address.toLowerCase());
  console.log(`visitor ${account.address} swap ${hash}`);
});
