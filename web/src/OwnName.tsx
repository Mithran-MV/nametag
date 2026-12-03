import { useEffect, useState } from "react";
import { getAddress, namehash, parseAbi, parseEventLogs, stringToHex, type Address, type Hash, type Hex } from "viem";

import { hookAbi } from "../../agents/src/abi.ts";
import { dnsEncode } from "../../ens/src/dns.ts";
import { registrationKey } from "../../ens/src/interop.ts";
import { CLAIM_SIGNATURE_TTL_MS, claimMessage } from "../../ens/src/visitor.ts";
import { api, follow, type Actions, type Job, type NameCheck, type Status, type Tier } from "./api.ts";
import { Badge } from "./Badge.tsx";
import { pct, short, tierName, units } from "./format.ts";
import { onSepolia, withMargin, type Clients } from "./wallet.ts";

const identityAbi = parseAbi([
  "function register(string agentURI, (string metadataKey, bytes metadataValue)[] metadata) returns (uint256 agentId)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);
const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)"]);

export type SwapResult = { hash: Hash; tier: Tier; fee: number; amountOut: bigint; lpFee: bigint };

/** What this browser remembers of a visitor's name, per account. The chain checks every step again. */
type Saved = { label: string; name: string; resolver: Address; agentId?: string; linked?: boolean; enrolled?: boolean };
const storeKey = (a: Address) => `nametag:name:${a.toLowerCase()}`;
function load(a: Address): Saved | undefined {
  try {
    const v = localStorage.getItem(storeKey(a));
    return v ? (JSON.parse(v) as Saved) : undefined;
  } catch {
    return undefined;
  }
}

type Props = {
  account?: Address;
  status?: Status;
  actions?: Actions;
  busy: boolean;
  guard: (what: () => Promise<void>) => Promise<void>;
  clients: () => Clients;
  swapAs: (identity: Hex | undefined, setPhase: (p?: string) => void) => Promise<SwapResult>;
};

/**
 * A visitor's own name (SPEC section 3, ADR-0006): the page creates `<label>.nametag.eth` on a resolver that
 * belongs to the visitor, then the visitor's wallet registers it with ERC-8004, links the two, enrolls and
 * swaps with it. The hook then prices the visitor by their own record.
 */
export function OwnName({ account, status, actions, busy, guard, clients, swapAs }: Props) {
  const [input, setInput] = useState("");
  const [check, setCheck] = useState<NameCheck>();
  const [checkError, setCheckError] = useState<string>();
  const [saved, setSaved] = useState<Saved>();
  const [job, setJob] = useState<Job>();
  const [phase, setPhase] = useState<string>();
  const [result, setResult] = useState<SwapResult>();
  const explorer = status?.explorer ?? "https://sepolia.etherscan.io";
  const parent = status?.parent ?? "nametag.eth";
  const claim = actions?.claim;

  function update(s: Saved) {
    if (account) {
      try {
        localStorage.setItem(storeKey(account), JSON.stringify(s));
      } catch {
        // private mode: the steps still work, they are just not remembered
      }
    }
    setSaved(s);
  }

  // What this browser remembers for this account, then the hook's own answer on whether it is enrolled.
  useEffect(() => {
    if (!account) return setSaved(undefined);
    const s = load(account);
    setSaved(s);
    if (s && !s.enrolled) {
      api.agent(s.name).then(
        (a) => {
          if (a.hook.enrolled && a.hook.account.toLowerCase() === account.toLowerCase()) update({ ...s, agentId: a.hook.agentId, linked: true, enrolled: true });
        },
        () => undefined,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);

  // Checks the label as the visitor types.
  useEffect(() => {
    setCheck(undefined);
    setCheckError(undefined);
    const label = input.trim().toLowerCase();
    if (!label) return;
    const t = setTimeout(() => api.name(label).then(setCheck, (e: unknown) => setCheckError(e instanceof Error ? e.message : String(e))), 350);
    return () => clearTimeout(t);
  }, [input]);

  async function mined(hash: Hash, what: string) {
    setPhase(`Waiting for the ${what} to land.`);
    const r = await clients().pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`The ${what} reverted: ${hash}`);
    return r;
  }

  const claimName = () =>
    guard(async () => {
      if (!account || !check?.available || !status) return;
      // The signature proves the address is this visitor's; it sends nothing and costs nothing.
      const expires = new Date(Date.now() + CLAIM_SIGNATURE_TTL_MS).toISOString();
      setPhase("Sign the claim in your wallet. It proves the address is yours and sends nothing.");
      const signature = await clients().wallet.signMessage({ account, message: claimMessage(check.name, account, status.chainId, expires) });
      setPhase(undefined);
      const j = await api.claim(check.label, account, expires, signature);
      setJob(j);
      const done = await follow(j.id, setJob);
      if (done.status === "unknown") {
        setPhase(`The page's wallet sent the transactions and is still waiting for them to land. Type ${check.label} again in a minute: once ${check.name} is yours, the page picks it up.`);
        return;
      }
      if (done.status !== "done" || !done.result?.resolver || !done.result.name) throw new Error(done.error ?? "The name could not be created.");
      update({ label: check.label, name: done.result.name, resolver: done.result.resolver });
    });

  /** A name this account already holds (a claim whose result the page missed): use it as it is. */
  const adopt = () => {
    if (!check?.resolver) return;
    setPhase(undefined);
    update({ label: check.label, name: check.name, resolver: check.resolver });
  };
  const mine = !!(account && check && !check.available && check.owner && getAddress(check.owner) === getAddress(account));

  const register = () =>
    guard(async () => {
      if (!account || !saved || !status) return;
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
      await onSepolia(clients().wallet);
      setPhase("Confirm the ERC-8004 registration in your wallet.");
      const hash = await clients().wallet.writeContract({
        account,
        address: status.contracts.identityRegistry,
        abi: identityAbi,
        functionName: "register",
        args: [agentURI, [{ metadataKey: "ens", metadataValue: stringToHex(saved.name) }]],
      });
      const r = await mined(hash, "registration");
      const [ev] = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: r.logs });
      if (!ev) throw new Error(`No Registered event in ${hash}`);
      update({ ...saved, agentId: ev.args.agentId.toString() });
      setPhase(undefined);
    });

  const link = () =>
    guard(async () => {
      if (!account || !saved?.agentId || !status) return;
      const key = registrationKey(status.chainId, status.contracts.identityRegistry, BigInt(saved.agentId));
      await onSepolia(clients().wallet);
      setPhase("Confirm the link in your wallet. It writes one text record on your name.");
      const hash = await clients().wallet.writeContract({ account, address: saved.resolver, abi: resolverAbi, functionName: "setText", args: [dnsEncode(saved.name), key, "1"] });
      await mined(hash, "link");
      update({ ...saved, linked: true });
      setPhase(undefined);
    });

  const enroll = () =>
    guard(async () => {
      if (!account || !saved?.agentId || !status) return;
      const { pub, wallet } = clients();
      await onSepolia(wallet);
      const args = [dnsEncode(saved.name), account, BigInt(saved.agentId)] as const;
      // A dry run first, so a missing link shows the hook's own reason before the wallet opens.
      const estimate = await pub.estimateContractGas({ account, address: status.contracts.hook, abi: hookAbi, functionName: "enroll", args });
      setPhase("Confirm the enrollment in your wallet.");
      const hash = await wallet.writeContract({ account, address: status.contracts.hook, abi: hookAbi, functionName: "enroll", args, gas: withMargin(estimate) });
      await mined(hash, "enrollment");
      update({ ...saved, linked: true, enrolled: true });
      setPhase(undefined);
    });

  const swapNamed = () =>
    guard(async () => {
      if (!saved) return;
      setResult(await swapAs(namehash(saved.name), setPhase));
      setPhase(undefined);
    });

  const name = saved?.name ?? check?.name ?? "your name";
  return (
    <div className="own-name">
      <h3 className="own-name-title">Or swap under a name of your own</h3>
      <p>
        Claim a name under {parent}, register it with ERC-8004 and enroll it. The hook then prices you by your own record: 0.30% while you are on probation, and 0.05% once
        enough of your trades are graded as harmless to the LPs. The page creates the name on a resolver that belongs to you; every other step is your wallet's.
      </p>
      <ol className="steps">
        <li>
          <h4>Claim a name</h4>
          {saved ? (
            <p>
              Yours: <strong>{saved.name}</strong>, on its own resolver <a href={`${explorer}/address/${saved.resolver}`}>{short(saved.resolver)}</a>.
            </p>
          ) : (
            <>
              <div className="claim-form">
                <label className="field">
                  <span>Name</span>
                  <span className="name-input">
                    <input value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} autoComplete="off" placeholder="your-agent" maxLength={24} disabled={!account} />
                    <span className="name-suffix">.{parent}</span>
                  </span>
                </label>
                <button type="button" className="button" disabled={!account || busy || !check?.available || claim?.enabled === false} onClick={claimName}>
                  Claim {check?.available ? check.name : "the name"}
                </button>
              </div>
              <p className="name-check" aria-live="polite">
                {checkError ??
                  (check
                    ? check.available
                      ? `${check.name} is free.`
                      : mine
                        ? `${check.name} is already yours.`
                        : `${check.name} is taken.`
                    : account
                      ? "3 to 24 characters: a-z, 0-9 and -."
                      : "Connect a wallet first.")}
                {mine && check?.resolver && (
                  <>
                    {" "}
                    <button type="button" className="link-button" onClick={adopt}>
                      Use it
                    </button>
                  </>
                )}
              </p>
              {claim && !claim.enabled && <p className="notice">{claim.reason}</p>}
            </>
          )}
          {job && (
            <ul className="job-steps" aria-live="polite">
              {job.steps.map((s, i) => (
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
              {(job.status === "running" || job.status === "queued") && <li>Working…</li>}
            </ul>
          )}
        </li>
        <li>
          <h4>Register it with ERC-8004</h4>
          <p>Your wallet registers an agent entry whose ens metadata names {name}.</p>
          {saved?.agentId ? (
            <p>Registered as agent {saved.agentId}.</p>
          ) : (
            <button type="button" className="button" disabled={!saved || busy} onClick={register}>
              Register in ERC-8004
            </button>
          )}
        </li>
        <li>
          <h4>Link the name to the entry</h4>
          <p>Your wallet writes the ENSIP-25 record on your name, pointing back at the entry. Only you can write records there.</p>
          {saved?.linked ? (
            <p>Linked.</p>
          ) : (
            <button type="button" className="button" disabled={!saved?.agentId || busy} onClick={link}>
              Link the name
            </button>
          )}
        </li>
        <li>
          <h4>Enroll in the hook</h4>
          <p>The hook checks all four links through ENS and ERC-8004, then binds the name to this account.</p>
          {saved?.enrolled ? (
            <p>Enrolled.</p>
          ) : (
            <button type="button" className="button" disabled={!saved?.linked || busy} onClick={enroll}>
              Enroll {saved?.name ?? "the name"}
            </button>
          )}
        </li>
        <li>
          <h4>Swap as {saved?.name ?? "your name"}</h4>
          <button type="button" className="button" disabled={!saved?.enrolled || busy || !status} onClick={swapNamed}>
            Swap 100 ntUSD as {saved?.name ?? "your name"}
          </button>
          {result && saved && (
            <div className="own-result">
              <Badge name={saved.name} tier={result.tier} feePips={result.fee} size="sm" />
              <p>
                The hook priced {saved.name} at the {tierName[result.tier].toLowerCase()} tier and charged {pct(result.fee)}. You paid {units(result.lpFee, 6, 6)} ntUSD to the
                pool's LPs and received {units(result.amountOut, 18)} ntETH. <a href={`${explorer}/tx/${result.hash}`}>See it on Etherscan</a>.
              </p>
            </div>
          )}
        </li>
      </ol>
      {phase && (
        <p className="receipt-status" aria-live="polite">
          {phase}
        </p>
      )}
    </div>
  );
}
