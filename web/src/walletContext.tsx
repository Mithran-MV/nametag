import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getAddress, type Address, type EIP1193Provider, type Hash } from "viem";
import { sepolia } from "viem/chains";

import { tokenAbi } from "../../agents/src/abi.ts";
import { api } from "./api.ts";
import { useLive } from "./data.tsx";
import { makeClients, type Clients } from "./wallet.ts";

declare global {
  interface Window {
    ethereum?: EIP1193Provider & { isMetaMask?: boolean; isRabby?: boolean; isCoinbaseWallet?: boolean; isBraveWallet?: boolean };
  }
}

/** A browser wallet the page found: announced through EIP-6963, or the plain injected `window.ethereum`. */
export type FoundWallet = { id: string; name: string; icon?: string; provider: EIP1193Provider };

/** What this browser remembers of a visitor's name, per account. The chain checks every step again. */
export type MyName = {
  label: string;
  name: string;
  /** The name's resolver, which belongs to the visitor. Unknown for a name found already enrolled. */
  resolver?: Address;
  agentId?: string;
  linked?: boolean;
  enrolled?: boolean;
  tx?: { claim?: Hash; register?: Hash; link?: Hash; enroll?: Hash };
};

export type Balances = { eth: bigint; ntUSD: bigint; ntETH: bigint };

type WalletState = {
  wallets: FoundWallet[];
  account?: Address;
  chainId?: number;
  onSepolia: boolean;
  walletName?: string;
  balances?: Balances;
  connecting: boolean;
  connect: (w: FoundWallet) => Promise<void>;
  disconnect: () => void;
  switchToSepolia: () => Promise<void>;
  refreshBalances: () => void;
  clients: () => Clients;
  myName?: MyName;
  saveMyName: (n: MyName | undefined) => void;
};

const WalletContext = createContext<WalletState | null>(null);
const LAST_WALLET = "nametag:wallet";
const nameKey = (a: Address) => `nametag:name:${a.toLowerCase()}`;
/** Names the visitor chose to forget ("Start over"): never rediscovered from the feed for this account. */
const forgotKey = (a: Address) => `nametag:forgot:${a.toLowerCase()}`;
function forgotten(a: Address): string[] {
  try {
    return JSON.parse(recall(forgotKey(a)) ?? "[]") as string[];
  } catch {
    return [];
  }
}

function injectedName(p: NonNullable<Window["ethereum"]>): string {
  if (p.isRabby) return "Rabby";
  if (p.isCoinbaseWallet) return "Coinbase Wallet";
  if (p.isBraveWallet) return "Brave Wallet";
  if (p.isMetaMask) return "MetaMask";
  return "Browser wallet";
}

/** The plain injected wallet, for a wallet that does not announce itself through EIP-6963. */
export function injectedWallet(): FoundWallet | undefined {
  const p = window.ethereum;
  return p ? { id: "injected", name: injectedName(p), provider: p } : undefined;
}

function store(key: string, value?: string) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // private mode: nothing is remembered, everything still works
  }
}
function recall(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const { status, feed } = useLive();
  const [wallets, setWallets] = useState<FoundWallet[]>([]);
  const [active, setActive] = useState<FoundWallet>();
  const [account, setAccount] = useState<Address>();
  const [chainId, setChainId] = useState<number>();
  const [balances, setBalances] = useState<Balances>();
  const [connecting, setConnecting] = useState(false);
  const [myName, setMyName] = useState<MyName>();
  // A switch of account clears the old account's balances and name in the same render, so nothing below ever
  // sees the new account next to the old one's numbers (a quest could otherwise be kept for the wrong account).
  const [shownFor, setShownFor] = useState<Address>();
  if (shownFor !== account) {
    setShownFor(account);
    setBalances(undefined);
    setMyName(undefined);
  }
  const tried = useRef(false);
  // The account right now: a read that finishes after the visitor switched accounts must not land on the new one.
  const current = useRef<Address | undefined>(undefined);
  useEffect(() => {
    current.current = account;
  }, [account]);
  const looked = useRef(new Set<string>());

  // EIP-6963: every installed wallet announces itself with a name and an icon. A wallet that does not is
  // still reachable as window.ethereum: listed at once, so a click right after the page loads finds it, and
  // dropped as soon as any wallet announces itself (that wallet is usually the same one, by its own name).
  useEffect(() => {
    const found = new Map<string, FoundWallet>();
    const publish = () => setWallets([...found.values()]);
    const addInjected = () => {
      const injected = injectedWallet();
      if (found.size > 0 || !injected) return;
      found.set(injected.id, injected);
      publish();
    };
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns: string }; provider: EIP1193Provider }>).detail;
      if (!d?.info || !d.provider) return;
      found.delete("injected");
      found.set(d.info.rdns || d.info.uuid, { id: d.info.rdns || d.info.uuid, name: d.info.name, icon: d.info.icon, provider: d.provider });
      publish();
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    addInjected();
    // A wallet that injects window.ethereum a moment after the page starts.
    const t = setTimeout(addInjected, 250);
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      clearTimeout(t);
    };
  }, []);

  // Reconnect the wallet used last time, without a prompt: eth_accounts answers only if the site is already allowed.
  useEffect(() => {
    if (tried.current || wallets.length === 0) return;
    const last = recall(LAST_WALLET);
    const w = wallets.find((x) => x.id === last);
    if (!w) return;
    tried.current = true;
    (w.provider.request({ method: "eth_accounts" }) as Promise<string[]>).then(
      async (accounts) => {
        if (!accounts?.[0]) return;
        setActive(w);
        setAccount(getAddress(accounts[0]));
        setChainId(Number(await w.provider.request({ method: "eth_chainId" })));
      },
      () => undefined,
    );
  }, [wallets]);

  // Follow the wallet when the visitor changes account or network in it.
  useEffect(() => {
    const p = active?.provider as (EIP1193Provider & { removeListener?: (e: string, f: (...a: unknown[]) => void) => void }) | undefined;
    if (!p?.on) return;
    const onAccounts = (...args: unknown[]) => {
      const list = args[0] as string[];
      setAccount(list?.[0] ? getAddress(list[0]) : undefined);
    };
    const onChain = (...args: unknown[]) => setChainId(Number(args[0] as string));
    p.on("accountsChanged", onAccounts as never);
    p.on("chainChanged", onChain as never);
    return () => {
      p.removeListener?.("accountsChanged", onAccounts);
      p.removeListener?.("chainChanged", onChain);
    };
  }, [active]);

  const clients = useCallback(() => {
    if (!active) throw new Error("Connect a wallet first.");
    return makeClients(active.provider);
  }, [active]);

  const connect = useCallback(async (w: FoundWallet) => {
    setConnecting(true);
    try {
      const { wallet } = makeClients(w.provider);
      const [a] = await wallet.requestAddresses();
      let id = await wallet.getChainId();
      if (id !== sepolia.id) {
        try {
          await wallet.switchChain({ id: sepolia.id });
          id = sepolia.id;
        } catch {
          // the visitor can switch later from the network button
        }
      }
      setActive(w);
      setAccount(a);
      setChainId(id);
      store(LAST_WALLET, w.id);
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    setActive(undefined);
    setAccount(undefined);
    setBalances(undefined);
    store(LAST_WALLET);
  }, []);

  const switchToSepolia = useCallback(async () => {
    if (!active) return;
    const { wallet } = makeClients(active.provider);
    await wallet.switchChain({ id: sepolia.id });
    setChainId(sepolia.id);
  }, [active]);

  const onSepolia = chainId === sepolia.id;

  const refreshBalances = useCallback(() => {
    if (!active || !account || !onSepolia || !status) return;
    const { pub } = makeClients(active.provider);
    const read = (address: Address) => pub.readContract({ address, abi: tokenAbi, functionName: "balanceOf", args: [account] });
    Promise.all([pub.getBalance({ address: account }), read(status.contracts.ntUSD), read(status.contracts.ntETH)]).then(
      ([eth, ntUSD, ntETH]) => current.current === account && setBalances({ eth, ntUSD, ntETH }),
      () => undefined,
    );
  }, [active, account, onSepolia, status]);

  useEffect(() => {
    setBalances(undefined);
    refreshBalances();
    if (!account) return;
    const t = setInterval(() => document.visibilityState === "visible" && refreshBalances(), 15_000);
    return () => clearInterval(t);
  }, [account, refreshBalances]);

  // The visitor's name: what this browser remembers, then the hook's own answer on whether it is enrolled.
  useEffect(() => {
    if (!account) return setMyName(undefined);
    let saved: MyName | undefined;
    try {
      const raw = recall(nameKey(account));
      saved = raw ? (JSON.parse(raw) as MyName) : undefined;
    } catch {
      saved = undefined;
    }
    setMyName(saved);
    if (saved && !saved.enrolled) {
      const s = saved;
      api.agent(s.name).then(
        (a) => {
          if (current.current === account && a.hook.enrolled && a.hook.account.toLowerCase() === account.toLowerCase()) {
            const next = { ...s, agentId: a.hook.agentId, linked: true, enrolled: true };
            store(nameKey(account), JSON.stringify(next));
            setMyName(next);
          }
        },
        () => undefined,
      );
    }
  }, [account]);

  // A name this account enrolled from another browser: the hook's own Enrolled events say which, and the
  // hook confirms it is still bound to this account.
  useEffect(() => {
    if (!account || myName || !feed?.rows) return;
    const row = feed.rows.find((r) => r.kind === "enrolled" && r.account.toLowerCase() === account.toLowerCase());
    if (row?.kind !== "enrolled" || !row.name || looked.current.has(row.name) || forgotten(account).includes(row.name)) return;
    const name = row.name;
    const label = name.split(".")[0];
    looked.current.add(name);
    api.agent(name).then(
      (a) => {
        if (current.current !== account || !a.hook.enrolled || a.hook.blocked || a.hook.account.toLowerCase() !== account.toLowerCase()) return;
        const found: MyName = { label, name, agentId: a.hook.agentId, linked: true, enrolled: true };
        store(nameKey(account), JSON.stringify(found));
        setMyName((current) => current ?? found);
      },
      () => undefined,
    );
  }, [account, myName, feed]);

  const saveMyName = useCallback(
    (n: MyName | undefined) => {
      if (account) store(nameKey(account), n ? JSON.stringify(n) : undefined);
      setMyName((was) => {
        // Forgotten on purpose: do not find it again, in this tab or after a reload.
        if (!n && was) {
          looked.current.add(was.name);
          if (account) store(forgotKey(account), JSON.stringify([...new Set([...forgotten(account), was.name])]));
        }
        return n;
      });
    },
    [account],
  );

  return (
    <WalletContext.Provider
      value={{
        wallets,
        account,
        chainId,
        onSepolia,
        walletName: active?.name,
        balances,
        connecting,
        connect,
        disconnect,
        switchToSepolia,
        refreshBalances,
        clients,
        myName,
        saveMyName,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletState {
  const w = useContext(WalletContext);
  if (!w) throw new Error("useWallet outside WalletProvider");
  return w;
}

/** A readable message from a wallet or viem error: the first line of its short message. */
export function errorText(e: unknown): string {
  const msg = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
  if (/user (rejected|denied)|rejected the request/i.test(msg)) return "You cancelled it in your wallet. Nothing was sent.";
  return msg.split("\n")[0];
}
