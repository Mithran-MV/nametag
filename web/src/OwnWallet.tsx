import { useState } from "react";
import { encodeAbiParameters, parseEventLogs, type Address, type EIP1193Provider, type Hex } from "viem";
import { sepolia } from "viem/chains";

import { hookAbi, managerAbi, swapTestAbi, tokenAbi } from "../../agents/src/abi.ts";
import { api, ApiError, follow, type Actions, type Job, type Status } from "./api.ts";
import { Badge } from "./Badge.tsx";
import { pct, short, tierName, units } from "./format.ts";
import { OwnName, type SwapResult } from "./OwnName.tsx";
import { makeClients, withMargin } from "./wallet.ts";

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

const SIZE = 100_000_000n; // 100 ntUSD, 6 decimals
const LIMIT_BPS = 200; // accept at most a 2% price move

/**
 * A visitor's own swap, from their own wallet: anonymous at first, so the hook charges the anonymous fee and
 * it goes to the pool's LPs, a third party paying into the pool. Then, with a name of their own (OwnName),
 * the hook prices them by their own record.
 */
export function OwnWallet({ status, actions }: { status?: Status; actions?: Actions }) {
  const [account, setAccount] = useState<Address>();
  const [faucetJob, setFaucetJob] = useState<Job>();
  const [phase, setPhase] = useState<string>();
  const [result, setResult] = useState<SwapResult>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const provider = typeof window === "undefined" ? undefined : window.ethereum;
  const explorer = status?.explorer ?? "https://sepolia.etherscan.io";

  function clients() {
    if (!provider) throw new Error("No browser wallet found.");
    return makeClients(provider);
  }

  async function guard(what: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await what();
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : e instanceof Error ? (e as { shortMessage?: string }).shortMessage ?? e.message : String(e);
      setError(msg.split("\n")[0]);
      setPhase(undefined);
    } finally {
      setBusy(false);
    }
  }

  const connect = () =>
    guard(async () => {
      const { wallet } = clients();
      const [a] = await wallet.requestAddresses();
      if ((await wallet.getChainId()) !== sepolia.id) await wallet.switchChain({ id: sepolia.id });
      setAccount(a);
    });

  const claim = () =>
    guard(async () => {
      if (!account) return;
      const job = await api.faucet(account);
      setFaucetJob(job);
      const done = await follow(job.id, setFaucetJob);
      if (done.status === "failed") throw new Error(done.error ?? "The faucet could not send.");
    });

  /** One 100 ntUSD swap from the visitor's wallet; `identity` is the node of an enrolled name, or none. */
  async function swapAs(identity: Hex | undefined, say: (p?: string) => void): Promise<SwapResult> {
    if (!account || !status) throw new Error("Connect a wallet first.");
    const { wallet, pub } = clients();
    if ((await wallet.getChainId()) !== sepolia.id) await wallet.switchChain({ id: sepolia.id });
    const { poolKey, contracts } = status;
    const have = await pub.readContract({ address: contracts.ntUSD, abi: tokenAbi, functionName: "balanceOf", args: [account] });
    if (have < SIZE) throw new Error("This wallet holds less than 100 ntUSD. Get test tokens first.");
    const allowance = await pub.readContract({ address: contracts.ntUSD, abi: tokenAbi, functionName: "allowance", args: [account, contracts.poolSwapTest] });
    if (allowance < SIZE) {
      say("Approve exactly 100 ntUSD for the swap router in your wallet.");
      const hash = await wallet.writeContract({ account, address: contracts.ntUSD, abi: tokenAbi, functionName: "approve", args: [contracts.poolSwapTest, SIZE] });
      say("Waiting for the approval to land.");
      const r = await pub.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error(`The approval reverted: ${hash}`);
    }
    const sqrtPriceX96 = BigInt((await api.status()).pool.sqrtPriceX96);
    const hookData = identity ? encodeAbiParameters([{ type: "bytes32" }], [identity]) : "0x";
    const args = [
      poolKey,
      { zeroForOne: true, amountSpecified: -SIZE, sqrtPriceLimitX96: limitFor(sqrtPriceX96) },
      { takeClaims: false, settleUsingBurn: false },
      hookData,
    ] as const;
    // The hook may write the block's price snapshot and grade queued trades on this swap, which a bare
    // estimate on the latest block does not see: the same margin the fleet uses (agents/src/pool.ts).
    const estimate = await pub.estimateContractGas({ account, address: contracts.poolSwapTest, abi: swapTestAbi, functionName: "swap", args });
    say("Confirm the swap in your wallet.");
    const hash = await wallet.writeContract({ account, address: contracts.poolSwapTest, abi: swapTestAbi, functionName: "swap", args, gas: withMargin(estimate) });
    say("Sent. Waiting for Sepolia to include it.");
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`The swap reverted: ${hash}`);
    const [priced] = parseEventLogs({ abi: hookAbi, eventName: "SwapPriced", logs: r.logs });
    const [sw] = parseEventLogs({ abi: managerAbi, eventName: "Swap", logs: r.logs });
    if (!priced || !sw) throw new Error(`No priced swap in ${hash}`);
    const tier = (["ANON", "PROBATION", "VERIFIED", "TRUSTED", "BLOCKED"] as const)[priced.args.tier];
    const amountIn = -sw.args.amount0;
    say(undefined);
    return { hash, tier, fee: priced.args.fee, amountOut: sw.args.amount1, lpFee: (amountIn * BigInt(priced.args.fee) + 999_999n) / 1_000_000n };
  }

  const swap = () =>
    guard(async () => {
      setResult(await swapAs(undefined, setPhase));
    });

  const faucet = actions?.faucet;
  return (
    <section className="section" aria-labelledby="wallet-title">
      <div className="section-head">
        <h2 id="wallet-title">Swap from your own wallet</h2>
        <p>
          With no name tag, the hook prices you as anonymous, and your fee goes to the pool's LPs. Claim a name of your own below and it prices you by your own
          record instead. You need a browser wallet on Sepolia. The test tokens are free.
        </p>
      </div>
      <ol className="steps">
        <li>
          <h3>Connect a wallet</h3>
          {account ? (
            <p>
              Connected: <span className="mono-break">{account}</span>
            </p>
          ) : provider ? (
            <button type="button" className="button" disabled={busy} onClick={connect}>
              Connect wallet
            </button>
          ) : (
            <p className="notice">No browser wallet found on this page. The buttons at the top need no wallet.</p>
          )}
        </li>
        <li>
          <h3>Get test tokens</h3>
          <p>
            {status ? `${units(status.faucetAmount.ntUSD, 6, 0)} ntUSD and ${units(status.faucetAmount.ntETH, 18)} ntETH` : "ntUSD and ntETH"}, once a day, plus{" "}
            {faucet ? units(faucet.drip, 18) : "0.003"} Sepolia ETH for gas if your wallet holds less than {faucet ? units(faucet.dripBelow, 18) : "0.002"}.
          </p>
          {faucet && !faucet.enabled && <p className="notice">{faucet.reason}</p>}
          <button type="button" className="button" disabled={!account || busy || faucet?.enabled === false} onClick={claim}>
            Get test tokens
          </button>
          {faucetJob && (
            <ul className="job-steps" aria-live="polite">
              {faucetJob.steps.map((s, i) => (
                <li key={i}>
                  {s.what}: {s.status}
                  {s.hash && (
                    <>
                      {" "}
                      <a href={`${explorer}/tx/${s.hash}`}>{short(s.hash, 4)}</a>
                    </>
                  )}
                  {s.note && ` (${s.note})`}
                </li>
              ))}
              {faucetJob.status === "running" && <li>Working…</li>}
              {faucetJob.status === "done" && <li>Done.</li>}
            </ul>
          )}
        </li>
        <li>
          <h3>Swap 100 ntUSD</h3>
          <button type="button" className="button" disabled={!account || busy || !status} onClick={swap}>
            Swap 100 ntUSD for ntETH
          </button>
          {phase && (
            <p className="receipt-status" aria-live="polite">
              {phase}
            </p>
          )}
          {result && (
            <div className="own-result">
              <Badge name={null} tier={result.tier} feePips={result.fee} size="sm" />
              <p>
                The hook priced you as {tierName[result.tier].toLowerCase()} and charged {pct(result.fee)}. You paid {units(result.lpFee, 6, 6)} ntUSD to the pool's
                LPs and received {units(result.amountOut, 18)} ntETH. <a href={`${explorer}/tx/${result.hash}`}>See it on Etherscan</a>.
              </p>
            </div>
          )}
        </li>
      </ol>
      <OwnName account={account} status={status} actions={actions} busy={busy} guard={guard} clients={clients} swapAs={swapAs} />
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** The sqrt price after a 2% move against a seller of ntUSD, as agents/src/pool.ts computes it. */
function limitFor(sqrtPriceX96: bigint): bigint {
  const MIN = 4295128740n;
  const scaled = (sqrtPriceX96 * BigInt(Math.round(Math.sqrt(1 - LIMIT_BPS / 10_000) * 1e9))) / 1_000_000_000n;
  return scaled <= MIN ? MIN : scaled;
}
