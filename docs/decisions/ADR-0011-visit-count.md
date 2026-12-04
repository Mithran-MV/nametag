# ADR-0011: A private visit count
Status: accepted (founder) · Date: 2026-12-04 · Asked by: the founder ("create a visitor count page", with a PIN)

## Decision
The founder gets a private page that says how many people opened the live site, when, on what, and from where. The page
and its numbers sit behind a PIN.

- **The beacon.** The page posts to `/api/visit` when it opens and when the visitor moves to another of its routes, and
  sends a heartbeat each minute while the tab is in view (`web/src/visits.ts`). It sends:
  - the path;
  - the referring page, on the first open only;
  - the browser's time zone and language;
  - two hints the user agent leaves out: a touch screen, and Brave.

  It sets no cookie and stores nothing in the browser.
- **What the server keeps** (`server/src/visits.ts`, in `server/.state/visits.jsonl`):
  - one line per open: the time, the path, the device, browser and system read from the user agent, the time zone, the
    language, and the referring site's host;
  - a pseudonymous visitor id: a keyed hash of the network address (IPv6 cut to its /64) and the user agent, under a salt
    that never leaves the server. It stays the same while a visitor keeps that network and browser, which is what the
    "came back another day" figure needs.

  No IP address is written. The touch and Brave hints only pick the device and browser names; they are not stored.
  Opens older than 120 days are dropped. Heartbeats are kept only in memory, for "here now". The files are root-only.
- **Caps, so a flood cannot take the live page down:**
  - the beacon takes 60 requests a minute per IPv4 address or IPv6 /48;
  - at most 3,000 opens a day are stored, 100 per visitor a day, and 100,000 in all;
  - opens past a cap are counted, not stored, and the private page says so.

  A state file that cannot be read turns the count off; it never stops the server from starting.
- **Not counted:** bots and scripts (by user agent), automated browsers (`navigator.webdriver`, so our own Playwright
  runs), and any browser signed in to the private page.
- **The private page** is served only at the path in `NAMETAG_VISITS_PATH`, a long random path. Its `login`, `logout`
  and `stats` routes sit under that path. The PIN is `NAMETAG_VISITS_PIN`. Both live only in the server's env file,
  never in this repo; without them the count is off and `/api/visit` does nothing.
  - **Signing in:** the PIN sets a signed, HttpOnly, Secure, SameSite=Strict cookie for 30 days. Changing the PIN signs
    every browser out.
  - **Wrong PINs:** after 5 from one address in 15 minutes, the server refuses before it checks the PIN. After 50 from
    anyone since the PIN was set, sign-in stays off until the PIN in the env file changes. Both counts are kept on disk,
    so a restart resets neither. The private path is the first secret: without it there is nothing to guess at.
  - **Signing out** signs out every browser, not only this one.
  - **Page safety:** the page runs only its own script, by a per-response CSP nonce. It is never cached, indexed or framed.
- **Where visitors are** is the browser's time zone, not an IP lookup. An IP-to-city database would mean downloading and
  hosting a third party's data on the server. The time zone is enough to tell India from Berlin from New York.

## Why
The founder asked for the same kind of page an earlier, unrelated project had. The count keeps as little as it can: no
cookie, no stored address, no cross-site id. It is still pseudonymous, not anonymous. The same browser on the same network
gets the same id for as long as opens are kept, and anyone holding both the salt and the file could test guessed IPv4
addresses against it. Both stay root-only on the server. The hash makes one browser on one network one visitor, so the
same person on a phone and a laptop counts twice. The page says so.

## Consequences
- The site now sends one small request per page open and one per minute while open. A failure is dropped silently, so
  counting can never break the page.
- The numbers undercount people who block the request or run scripts off, and people behind one shared address with the
  same browser, who count as one. They overcount people on several networks.
- Someone who learns the private path can turn sign-in off by spending the 50 wrong PINs; changing the PIN on the server
  turns it back on.
- The code is public, so the counting method can be checked. The private path and the PIN are not public.
