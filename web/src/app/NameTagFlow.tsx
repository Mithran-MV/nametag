import { useEffect, useState, type ReactNode } from "react";
import { getAddress, namehash, parseAbi, parseEventLogs, stringToHex, type Hash } from "viem";

import { hookAbi } from "../../../agents/src/abi.ts";
import { dnsEncode } from "../../../ens/src/dns.ts";
import { registrationKey } from "../../../ens/src/interop.ts";
import { CLAIM_SIGNATURE_TTL_MS, claimMessage } from "../../../ens/src/visitor.ts";
import { api, ApiError, follow, type Job, type NameCheck, type Tier } from "../api.ts";
import { Badge } from "../Badge.tsx";
import { explorerOf, useLive } from "../data.tsx";
import { label, pct, short, tierName, units } from "../format.ts";
import { Link, usePath } from "../router.tsx";
import { swapFromWallet, type SwapResult } from "../swap.ts";
import { errorText, useWallet, type MyName } from "../walletContext.tsx";
import { onSepolia, waitMined, withMargin } from "../wallet.ts";
import { faucetLine, JobSteps, useFaucet } from "./parts.tsx";
import { useConnect } from "./WalletButton.tsx";

const identityAbi = parseAbi([
  "function register(string agentURI, (string metadataKey, bytes metadataValue)[] metadata) returns (uint256 agentId)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);
const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)"]);

const FIRST_SWAP = 100_000_000n; // 100 ntUSD, 6 decimals
const GAS_FLOOR = 1_000_000_000_000_000n; // 0.001 Sepolia ETH

type Key = "claim" | "register" | "link" | "enroll" | "swap";
const STEPS: { key: Key; title: string; std: string; later: string }[] = [
  { key: "claim", title: "Claim a name", std: "ENS", later: "A subname under nametag.eth, on a resolver that belongs to your wallet." },
  { key: "register", title: "Register as an agent", std: "ERC-8004", later: "Your wallet creates an agent entry whose ens metadata names your name." },
  { key: "link", title: "Link the two", std: "ENSIP-25", later: "One text record on your name points back at the entry." },
  { key: "enroll", title: "Enroll at the door", std: "the hook", later: "The hook checks all four links on chain, then binds the name to your account." },
  { key: "swap", title: "Swap under your name", std: "Uniswap v4", later: "The hook prices you by your own record from now on." },
];

/**
 * A visitor's own name tag (SPEC section 3, ADR-0006), one step at a time: the page creates `<label>.nametag.eth`
 * on a resolver that belongs to the visitor, then the visitor's own wallet registers it with ERC-8004, links
 * the two, enrolls it at the hook and swaps under it.
 */
export function NameTagFlow() {
  const { status, actions, refresh } = useLive();
  const w = useWallet();
  const { connectAny } = useConnect();
  const { query } = usePath();
  const tokens = useFaucet();
  const [input, setInput] = useState(() => query.get("label") ?? "");
  const [check, setCheck] = useState<NameCheck>();
  const [checkError, setCheckError] = useState<string>();
  const [job, setJob] = useState<Job>();
  const [phase, setPhase] = useState<string>();
  const [sent, setSent] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<SwapResult>();
  const [standing, setStanding] = useState<{ tier: Tier; feePips: number; score: number; graded: number }>();

  const saved = w.myName;
  const parent = status?.parent ?? "nametag.eth";
  const explorer = explorerOf(status);
  const claim = actions?.claim;
  const now: Key = !saved ? "claim" : !saved.agentId ? "register" : !saved.linked ? "link" : !saved.enrolled ? "enroll" : "swap";
  const at = STEPS.findIndex((s) => s.key === now);
  const typed = input.trim().toLowerCase();

  // Checks the label as the visitor types.
  useEffect(() => {
    setCheck(undefined);
    setCheckError(undefined);
    if (!typed || saved) return;
    const t = setTimeout(() => api.name(typed).then(setCheck, (e: unknown) => setCheckError(e instanceof ApiError ? e.message : "The server could not be reached.")), 350);
    return () => clearTimeout(t);
  }, [typed, saved]);

  // Once enrolled, what the hook charges this name now.
  useEffect(() => {
    if (!saved?.enrolled) return setStanding(undefined);
    api.agent(saved.name).then(
      (a) => setStanding({ tier: a.hook.blocked ? "BLOCKED" : a.quote.tier, feePips: a.quote.feePips, score: a.hook.score, graded: a.hook.graded }),
      () => undefined,
    );
  }, [saved?.enrolled, saved?.name, result]);

  async function guard(what: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await what();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : errorText(e));
    } finally {
      setBusy(false);
      setPhase(undefined);
      setSent(undefined);
    }
  }

  /** Waits for the step's transaction however long it takes, so a slow block never invites a second one. */
  async function mined(hash: Hash, what: string) {
    setSent(hash);
    setPhase(`Waiting for the ${what} to land on Sepolia, usually about 12 seconds.`);
    return waitMined(w.clients().pub, hash, what);
  }

  const save = (n: MyName) => w.saveMyName(n);

  const claimName = () =>
    guard(async () => {
      if (!w.account || !check?.available || !status) return;
      // The signature proves the address is this visitor's; it sends nothing and costs nothing.
      const expires = new Date(Date.now() + CLAIM_SIGNATURE_TTL_MS).toISOString();
      setPhase("Sign the claim in your wallet. It proves the address is yours and sends nothing.");
      const signature = await w.clients().wallet.signMessage({ account: w.account, message: claimMessage(check.name, w.account, status.chainId, expires) });
      setPhase("Creating your name on Sepolia. This takes two transactions, about half a minute.");
      const j = await api.claim(check.label, w.account, expires, signature);
      setJob(j);
      const done = await follow(j.id, setJob);
      if (done.status === "unknown") throw new Error(`The transactions are sent but have not landed yet. Type ${check.label} again in a minute: once it is yours, the page picks it up.`);
      if (done.status !== "done" || !done.result?.resolver || !done.result.name) throw new Error(done.error ?? "The name could not be created.");
      const tx = done.steps.filter((s) => s.hash).at(-1)?.hash;
      save({ label: check.label, name: done.result.name, resolver: done.result.resolver, tx: { claim: tx } });
      setJob(undefined);
    });

  /** A name this account already holds (a claim whose result the page missed): use it as it is. */
  const mine = !!(w.account && check && !check.available && check.owner && getAddress(check.owner) === getAddress(w.account));
  const adopt = () => check?.resolver && save({ label: check.label, name: check.name, resolver: check.resolver });

  const register = () =>
    guard(async () => {
      if (!w.account || !saved || !status) return;
      const card = {
        type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
        name: saved.name,
        description: "A visitor's agent on the Nametag pool",
        endpoints: [
          { name: "ENS", endpoint: saved.name },
          { name: "MCP", endpoint: `${location.origin}/mcp` },
        ],
      };
      const agentURI = `data:application/json;base64,${btoa(JSON.stringify(card))}`;
      const { wallet } = w.clients();
      await onSepolia(wallet);
      setPhase("Confirm the ERC-8004 registration in your wallet.");
      const hash = await wallet.writeContract({
        account: w.account,
        address: status.contracts.identityRegistry,
        abi: identityAbi,
        functionName: "register",
        args: [agentURI, [{ metadataKey: "ens", metadataValue: stringToHex(saved.name) }]],
      });
      const r = await mined(hash, "registration");
      const [ev] = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: r.logs });
      if (!ev) throw new Error(`No Registered event in ${r.transactionHash}`);
      save({ ...saved, agentId: ev.args.agentId.toString(), tx: { ...saved.tx, register: r.transactionHash } });
    });

  const link = () =>
    guard(async () => {
      if (!w.account || !saved?.agentId || !saved.resolver || !status) return;
      const key = registrationKey(status.chainId, status.contracts.identityRegistry, BigInt(saved.agentId));
      const { wallet } = w.clients();
      await onSepolia(wallet);
      setPhase("Confirm the link in your wallet. It writes one text record on your name.");
      const hash = await wallet.writeContract({ account: w.account, address: saved.resolver, abi: resolverAbi, functionName: "setText", args: [dnsEncode(saved.name), key, "1"] });
      const r = await mined(hash, "link");
      save({ ...saved, linked: true, tx: { ...saved.tx, link: r.transactionHash } });
    });

  const enroll = () =>
    guard(async () => {
      if (!w.account || !saved?.agentId || !status) return;
      const { pub, wallet } = w.clients();
      await onSepolia(wallet);
      const args = [dnsEncode(saved.name), w.account, BigInt(saved.agentId)] as const;
      // A dry run first, so a missing link shows the hook's own reason before the wallet opens.
      setPhase("Asking the hook to check your four links.");
      const estimate = await pub.estimateContractGas({ account: w.account, address: status.contracts.hook, abi: hookAbi, functionName: "enroll", args });
      setPhase("Confirm the enrollment in your wallet.");
      const hash = await wallet.writeContract({ account: w.account, address: status.contracts.hook, abi: hookAbi, functionName: "enroll", args, gas: withMargin(estimate) });
      const r = await mined(hash, "enrollment");
      save({ ...saved, linked: true, enrolled: true, tx: { ...saved.tx, enroll: r.transactionHash } });
      refresh();
    });

  const swapNamed = () =>
    guard(async () => {
      if (!w.account || !saved || !status) return;
      setResult(await swapFromWallet({ account: w.account, clients: w.clients(), status, amount: FIRST_SWAP, identity: namehash(saved.name), say: setPhase, onSent: setSent }));
      w.refreshBalances();
      refresh();
    });

  // What the visitor needs before the current step: a wallet, Sepolia, gas, and for the swap, ntUSD.
  const lowGas = !!w.balances && w.balances.eth < GAS_FLOOR;
  const lowUsd = !!w.balances && w.balances.ntUSD < FIRST_SWAP;
  const needs = (): { label: string; run: () => void; note?: string } | null => {
    if (!w.account) return { label: "Connect wallet", run: connectAny };
    if (!w.onSepolia) return { label: "Switch to Sepolia", run: () => void guard(w.switchToSepolia) };
    if (now !== "claim" && (lowGas || (now === "swap" && lowUsd)) && tokens.faucet?.enabled !== false && tokens.faucet?.yourLeftToday !== 0)
      return { label: "Get free test tokens", run: () => void tokens.run(), note: faucetLine(status, tokens.faucet) };
    return null;
  };
  const gate = needs();

  function act(text: string, run: () => void, off = false): ReactNode {
    if (gate)
      return (
        <>
          <button type="button" className="button button-red" disabled={busy || tokens.busy || w.connecting} onClick={gate.run}>
            {gate.label}
          </button>
          {gate.note && <p className="step-hint">{gate.note}</p>}
        </>
      );
    return (
      <button type="button" className="button button-red" disabled={busy || off} onClick={run}>
        {busy && <span className="spinner" aria-hidden="true" />}
        {text}
      </button>
    );
  }

  const tx = (hash?: Hash) =>
    hash ? (
      <a className="step-tx" href={`${explorer}/tx/${hash}`}>
        tx {short(hash, 4)}
      </a>
    ) : null;

  function doneLine(k: Key): ReactNode {
    if (!saved) return null;
    switch (k) {
      case "claim":
        return (
          <>
            <p>
              Yours: <strong>{saved.name}</strong>
              {saved.resolver && (
                <>
                  , on its own resolver <a href={`${explorer}/address/${saved.resolver}`}>{short(saved.resolver)}</a>
                </>
              )}
            </p>
            {tx(saved.tx?.claim)}
          </>
        );
      case "register":
        return (
          <>
            <p>Registered as agent {saved.agentId}.</p>
            {tx(saved.tx?.register)}
          </>
        );
      case "link":
        return (
          <>
            <p>Linked.</p>
            {tx(saved.tx?.link)}
          </>
        );
      case "enroll":
        return (
          <>
            <p>Enrolled.</p>
            {tx(saved.tx?.enroll)}
          </>
        );
      default:
        return null;
    }
  }

  function panel(k: Key): ReactNode {
    switch (k) {
      case "claim":
        return (
          <>
            <div className="claim-form">
              <label className="field">
                <span className="visually-hidden">Name</span>
                <span className="name-input">
                  <input value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} autoComplete="off" placeholder="your-agent" maxLength={24} />
                  <span className="name-suffix">.{parent}</span>
                </span>
              </label>
              {w.account && w.onSepolia ? (
                <button type="button" className="button button-red" disabled={busy || !check?.available || claim?.enabled === false} onClick={claimName}>
                  {busy && <span className="spinner" aria-hidden="true" />}
                  Claim {check?.available ? check.name : "the name"}
                </button>
              ) : (
                act("", () => undefined)
              )}
            </div>
            <p className={`name-check${check ? (check.available ? " is-free" : mine ? " is-mine" : " is-taken") : ""}`} aria-live="polite">
              {checkError ??
                (check
                  ? check.available
                    ? `${check.name} is free.`
                    : mine
                      ? `${check.name} is already yours.`
                      : `${check.name} is taken.`
                  : "3 to 24 characters: a to z, 0 to 9 and hyphens.")}
              {mine && check?.resolver && (
                <>
                  {" "}
                  <button type="button" className="link-button" onClick={adopt}>
                    Use it
                  </button>
                </>
              )}
            </p>
            <p className="step-hint">You sign one message, which is free and sends nothing. Our server then creates the name and hands its resolver to your wallet.</p>
            {claim && !claim.enabled && <p className="notice">{claim.reason}</p>}
            {job && <JobSteps job={job} />}
          </>
        );
      case "register":
        return (
          <>
            <p className="step-hint">One transaction from your wallet to the ERC-8004 Identity Registry. Its ens metadata names {saved?.name}.</p>
            {act("Register in ERC-8004", register)}
          </>
        );
      case "link":
        return (
          <>
            <p className="step-hint">
              Your wallet writes the ENSIP-25 record on {saved?.name}, pointing back at agent {saved?.agentId}. Only you can write records there.
            </p>
            {act("Link the name", link)}
          </>
        );
      case "enroll":
        return (
          <>
            <p className="step-hint">The hook checks the name, the resolver, the agent entry and the link, then binds {saved?.name} to your account.</p>
            {act(`Enroll ${saved?.name ?? "the name"}`, enroll)}
          </>
        );
      case "swap":
        return (
          <>
            {!result && <p className="step-hint">Your first swap under the name: 100 ntUSD for ntETH. The hook reads your name from the swap's hookData.</p>}
            {!result && act(`Swap 100 ntUSD as ${saved?.name ?? "your name"}`, swapNamed)}
            {result && saved && (
              <div className="own-result swap-receipt" aria-live="polite">
                <Badge name={saved.name} tier={result.tier} feePips={result.fee} size="sm" stamp />
                <div className="swap-receipt-text">
                  <p className="swap-receipt-head">
                    The hook priced {saved.name} at the {tierName[result.tier].toLowerCase()} tier and charged {pct(result.fee)}.
                  </p>
                  <p>
                    You paid {units(result.lpFee, 6, 6)} ntUSD to the pool's LPs and received {units(result.amountOut, 18)} ntETH.
                  </p>
                  <a href={`${explorer}/tx/${result.hash}`}>See it on Etherscan</a>
                </div>
              </div>
            )}
            {result && (
              <p className="step-next">
                Keep trading as {label(saved!.name)} from the <Link to="/app">Swap</Link> page. Each named trade is graded a few blocks later; clean ones move you toward{" "}
                {status ? pct(status.params.feeTrusted) : "0.05%"}.
              </p>
            )}
          </>
        );
    }
  }

  const shown = saved?.label ?? (typed || null);
  const shownTier: Tier = standing?.tier ?? (saved?.enrolled ? "PROBATION" : "ANON");
  const p = status?.params;

  return (
    <div className="name-layout own-name">
      <div className="name-preview">
        <h1>Get a name tag</h1>
        <p className="name-lede">Four steps from your own wallet on Sepolia. After that, the hook prices your swaps by your own record instead of as a stranger's.</p>
        <div className={`tag tag-xl tier-${saved?.enrolled ? shownTier.toLowerCase() : shown ? "probation" : "anon"}${saved?.enrolled ? "" : " is-draft"}`}>
          <div className="tag-band">
            <span className="tag-hello">Hello</span>
            <span className="tag-my">my name is</span>
          </div>
          <div className="tag-body">
            <span className={`tag-name${shown ? "" : " tag-noname"}`}>{shown ?? "your name"}</span>
            <span className="tag-full">
              {shown ?? "yourname"}.{parent}
            </span>
          </div>
          {saved?.enrolled && standing && (
            <span className="tag-stamp" aria-hidden="true">
              {standing.tier === "BLOCKED" ? "DENIED" : pct(standing.feePips)}
            </span>
          )}
        </div>
        <ol className="ladder" aria-label="What the hook charges you">
          <li className={`tier-anon${!saved?.enrolled ? " is-here" : ""}`}>
            <span>No name</span>
            <strong>{p ? pct(p.feeAnon) : "1.00%"}</strong>
          </li>
          <li className={`tier-probation${saved?.enrolled && shownTier !== "TRUSTED" ? " is-here" : ""}`}>
            <span>New name</span>
            <strong>{p ? pct(p.feeBase) : "0.30%"}</strong>
          </li>
          <li className={`tier-trusted${shownTier === "TRUSTED" ? " is-here" : ""}`}>
            <span>Regular</span>
            <strong>{p ? pct(p.feeTrusted) : "0.05%"}</strong>
          </li>
        </ol>
        {standing && (
          <p className="name-standing">
            Now: {tierName[standing.tier]}, score {standing.score} after {standing.graded} graded trades.
          </p>
        )}
      </div>

      <div className="name-steps">
        <ol className="stepper">
          {STEPS.map((s, i) => {
            const state = i < at ? "done" : i === at ? "now" : "later";
            return (
              <li key={s.key} className={`step is-${state}`} aria-current={state === "now" ? "step" : undefined}>
                <span className="step-mark" aria-hidden="true">
                  {state === "done" ? (
                    <svg viewBox="0 0 16 16" width="14" height="14">
                      <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    i + 1
                  )}
                </span>
                <div className="step-body">
                  <h2 className="step-title">
                    {s.title} <span className="step-std">{s.std}</span>
                  </h2>
                  {state === "done" && <div className="step-done">{doneLine(s.key)}</div>}
                  {state === "now" && <div className="step-now">{panel(s.key)}</div>}
                  {state === "later" && <p className="step-later">{s.later}</p>}
                </div>
              </li>
            );
          })}
        </ol>
        {phase && (
          <p className="phase" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            {phase}
          </p>
        )}
        {busy && sent && (
          <p className="step-hint">
            Sent: <a href={`${explorer}/tx/${sent}`}>{short(sent, 6)} on Etherscan</a>. This page waits for it, however long Sepolia takes.
          </p>
        )}
        {tokens.job && <JobSteps job={tokens.job} />}
        {(error || tokens.error) && (
          <p className="notice notice-error" role="alert">
            {error ?? tokens.error}
          </p>
        )}
        {saved && (
          <p className="name-reset">
            This browser remembers {saved.name} for this wallet.{" "}
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => {
                w.saveMyName(undefined);
                setResult(undefined);
                setInput("");
              }}
            >
              Start over with another name
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
