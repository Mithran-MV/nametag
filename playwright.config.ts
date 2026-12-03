import { defineConfig } from "@playwright/test";

/**
 * The visitor path against the live page (or NAMETAG_URL, such as a local server). These tests send real
 * Sepolia transactions through the page's demo swap and faucet, so they count against the page's limits.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 240_000,
  expect: { timeout: 90_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.NAMETAG_URL ?? "https://nametag.hacklabs.in",
    channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome",
    trace: "retain-on-failure",
  },
});
