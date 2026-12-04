/**
 * The visit count (ADR-0011). The page tells the server when it opens, when the visitor moves to another of its routes, and
 * once a minute while the tab is in view, so the founder's private page can say how many people came and how many are here
 * now. It sends the path, the referring page (first open only), the time zone and language, and two hints the user agent
 * leaves out (a touch screen, Brave). It sets no cookie and stores nothing; the server keeps no IP address.
 */

type Kind = "open" | "beat";

function send(k: Kind, referrer?: string) {
  const nav = navigator as Navigator & { brave?: unknown };
  let z: string | undefined;
  try {
    z = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    z = undefined;
  }
  const body = JSON.stringify({ k, p: location.pathname, r: referrer || undefined, z, l: navigator.language, touch: navigator.maxTouchPoints > 1, brave: nav.brave !== undefined, wd: navigator.webdriver === true });
  // Counting must never break the page: no await, and every failure is dropped.
  fetch("/api/visit", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true, credentials: "same-origin" }).catch(() => {});
}

let started = false;

export function startVisitCount() {
  if (started || import.meta.env.DEV || navigator.webdriver) return;
  started = true;
  let path = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  // An open is sent once the path has held for a second, so a redirect (the town falls back to /classic when it cannot
  // draw) counts as one open of the page the visitor lands on.
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (location.pathname === path) return; // a hash or query change is the same page
    const first = path === "";
    path = location.pathname;
    send("open", first ? document.referrer : undefined);
  };
  const open = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, 1000);
  };
  open();
  addEventListener("popstate", open);
  addEventListener("pagehide", () => {
    if (timer !== undefined) flush();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") send("beat");
  }, 60_000);
}
