import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { explorerOf, useLive } from "../data.tsx";
import { label, short, units } from "../format.ts";
import { errorText, injectedWallet, useWallet, type FoundWallet } from "../walletContext.tsx";

type Picker = { connectAny: () => void };
const PickerContext = createContext<Picker>({ connectAny: () => undefined });

/** `connectAny()`: one installed wallet connects straight away; several open the picker; none opens install help. */
export const useConnect = () => useContext(PickerContext);

/** Holds the wallet picker: a native modal dialog listing every wallet this browser announced (EIP-6963). */
export function WalletPickerProvider({ children }: { children: ReactNode }) {
  const w = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string>();
  const [trying, setTrying] = useState<string>();

  const use = useCallback(
    async (found: FoundWallet, fromDialog: boolean) => {
      setError(undefined);
      setTrying(found.id);
      try {
        await w.connect(found);
        dialog.current?.close();
      } catch (e) {
        setError(errorText(e));
        if (!fromDialog) dialog.current?.showModal();
      } finally {
        setTrying(undefined);
      }
    },
    [w],
  );

  const connectAny = useCallback(() => {
    setError(undefined);
    // In the first frame after the app mounts, the list may not be published yet: fall back to window.ethereum.
    const injected = injectedWallet();
    const list = w.wallets.length > 0 ? w.wallets : injected ? [injected] : [];
    if (list.length === 1) void use(list[0], false);
    else dialog.current?.showModal();
  }, [w.wallets, use]);

  return (
    <PickerContext.Provider value={{ connectAny }}>
      {children}
      <dialog
        ref={dialog}
        className="picker"
        aria-labelledby="picker-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close(); // a click on the backdrop
        }}
      >
        <div className="picker-inner">
          <div className="picker-head">
            <h2 id="picker-title">{w.wallets.length ? "Connect a wallet" : "No wallet in this browser"}</h2>
            <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
              <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
                <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          {w.wallets.length > 0 ? (
            <ul className="picker-list">
              {w.wallets.map((x) => (
                <li key={x.id}>
                  <button type="button" className="picker-wallet" disabled={!!trying} onClick={() => use(x, true)}>
                    {x.icon ? <img src={x.icon} alt="" width="32" height="32" /> : <span className="picker-noicon" aria-hidden="true" />}
                    <span className="picker-name">{x.name}</span>
                    <span className="picker-state">{trying === x.id ? "Check your wallet…" : "Installed"}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="picker-none">
              <p>Swapping from your own wallet needs a browser wallet extension. Any EIP-6963 wallet works, for example:</p>
              <ul>
                <li>
                  <a href="https://metamask.io/download/">MetaMask</a>
                </li>
                <li>
                  <a href="https://rabby.io/">Rabby</a>
                </li>
                <li>
                  <a href="https://www.coinbase.com/wallet/downloads">Coinbase Wallet</a>
                </li>
              </ul>
              <p>No wallet at all? The demo swaps on the Swap page send real swaps from our own agents.</p>
            </div>
          )}
          {error && (
            <p className="notice notice-error" role="alert">
              {error}
            </p>
          )}
          <p className="picker-foot">Nametag runs on the Sepolia testnet with free test tokens. Nothing here costs real money.</p>
        </div>
      </dialog>
    </PickerContext.Provider>
  );
}

/** Connect, or the connected account with its balances in a small menu. */
export function WalletButton() {
  const w = useWallet();
  const { status } = useLive();
  const { connectAny } = useConnect();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!w.account) {
    return (
      <button type="button" className="button button-red wallet-connect" disabled={w.connecting} onClick={connectAny}>
        {w.connecting ? "Connecting…" : "Connect wallet"}
      </button>
    );
  }

  const b = w.balances;
  const tag = w.myName?.enrolled ? label(w.myName.name) : null;
  async function copy() {
    try {
      await navigator.clipboard.writeText(w.account!);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard refused: the address is on screen to select by hand
    }
  }
  return (
    <div className="wallet" ref={box}>
      <button type="button" className="wallet-chip" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        <span className="wallet-avatar" style={{ "--hue": parseInt(w.account.slice(2, 6), 16) % 360 } as CSSProperties} aria-hidden="true" />
        <span className="wallet-addr">{tag ?? short(w.account, 4)}</span>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="wallet-menu" role="dialog" aria-label="Your wallet">
          <p className="wallet-menu-via">Connected with {w.walletName ?? "a browser wallet"}</p>
          <p className="wallet-menu-addr mono">{w.account}</p>
          <div className="wallet-menu-actions">
            <button type="button" className="button button-quiet button-small" onClick={copy}>
              {copied ? "Copied" : "Copy address"}
            </button>
            <a className="button button-quiet button-small" href={`${explorerOf(status)}/address/${w.account}`}>
              Etherscan
            </a>
          </div>
          <dl className="wallet-balances">
            <div>
              <dt>Sepolia ETH</dt>
              <dd>{b ? units(b.eth, 18, 4) : "…"}</dd>
            </div>
            <div>
              <dt>ntUSD</dt>
              <dd>{b ? units(b.ntUSD, 6, 2) : "…"}</dd>
            </div>
            <div>
              <dt>ntETH</dt>
              <dd>{b ? units(b.ntETH, 18, 4) : "…"}</dd>
            </div>
          </dl>
          {w.myName && (
            <p className="wallet-menu-name">
              Name tag: <strong>{w.myName.name}</strong>
              {w.myName.enrolled ? "" : " (not enrolled yet)"}
            </p>
          )}
          <button
            type="button"
            className="button button-quiet button-small wallet-disconnect"
            onClick={() => {
              setOpen(false);
              w.disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}

/** Which network the wallet is on, with a one-click switch when it is not Sepolia. */
export function NetworkPill() {
  const w = useWallet();
  const [error, setError] = useState(false);
  if (w.account && !w.onSepolia) {
    return (
      <button
        type="button"
        className="net-pill is-wrong"
        title={error ? "Your wallet did not switch. Pick Sepolia in the wallet itself." : undefined}
        onClick={() => w.switchToSepolia().then(() => setError(false), () => setError(true))}
      >
        Switch to Sepolia
      </button>
    );
  }
  return (
    <span className="net-pill">
      <span className="live-dot" aria-hidden="true" />
      Sepolia
    </span>
  );
}
