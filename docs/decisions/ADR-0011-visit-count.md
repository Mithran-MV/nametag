# ADR-0011: A private visit count
Status: accepted (founder) · Date: 2026-12-04 · Asked by: the founder ("create a visitor count page", with a PIN)
Changed: 2026-12-04, a city map, asked by the founder ("add the city map", the same kind an earlier, unrelated project has)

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
    language, the referring site's host, and the visitor's city (below);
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
- **Where visitors are: a big city, never finer** (`server/src/geo.ts`). When an open is stored, the server looks its
  address up in a local copy of DB-IP's free City Lite database and then drops the address. What is kept is a city of
  100,000 people or more (GeoNames) in the same country, its country and its centre:
  - a city of a million or more within 50 km, if there is one, so Avadi reads as Chennai;
  - else the nearest city of 100,000 or more, at any distance, so Ooty reads as Coimbatore;
  - in a country with no city that big, only the country, at coordinates rounded to one decimal.

  A village never keeps its own name. An address DB-IP places only by country gets no place. A heartbeat reuses its
  visitor's place, and an open past a cap is not looked up. Two cities with one name stay two places. With no city data on
  the server, opens keep no place and the page says so.
  - **Reading the database:** the file is about 125 MB, and the server is short of memory and shared with other sites.
    So the server reads it in place, a few bytes per lookup, by MaxMind's published file format. It never loads the whole
    file. One lookup decodes at most 5,000 values, and no string over 64 KB, so a broken file cannot stall the server.
    Tests check the reader against files built byte by byte from that format, broken ones included. On the server, with
    the December 2026 file (28-bit records), addresses of known place came back right: Google's DNS in Mountain View,
    Jio and Airtel IPv6 ranges in Indian cities, Google's German range in Frankfurt. A lookup took 0.3 ms, and the
    server's memory did not grow.
  - **Getting the data:** `scripts/geo-update.sh` downloads both files to a fresh temporary directory, checks them, and
    installs them in `server/.state/geo`. The check needs a city database that places Google's public DNS in the US, and
    thousands of big cities, Chennai among them. Both sources are CC BY 4.0, credited on the page. The server opens the
    files when it starts. DB-IP publishes a new file each month; running the script again and restarting picks it up.
  - **The map:** the private page draws one dot per city, sized by visitors, with an India view and a World view. A green
    ring marks a city with someone there now. A Cities list beside the map gives the same numbers as text.
  - **What the map loads:** Leaflet 1.9.4 from cdnjs, pinned by its SRI hash and allowed by the page's nonce (the CSP also
    names its one stylesheet). It loads only after sign-in. Tiles come from OpenStreetMap's tile servers, which ask for a referrer. Each tile request sends this
    site's origin only, never the private path; the page itself keeps `no-referrer`. So the founder's browser asks
    OpenStreetMap for tiles each time it opens the page, and cdnjs for the library. Visitors' browsers never do: the
    public site loads nothing new.

## Why
The founder asked for the same kind of page an earlier, unrelated project had, and then for its city map. The count keeps
as little as it can: no cookie, no stored address, no cross-site id, and a place no finer than a city. It is still
pseudonymous, not anonymous. The same browser on the same network
gets the same id for as long as opens are kept, and anyone holding both the salt and the file could test guessed IPv4
addresses against it. Both stay root-only on the server. The hash makes one browser on one network one visitor, so the
same person on a phone and a laptop counts twice. The page says so. The city adds coarse location to each open. Beside the
pseudonym, a small place could narrow down who a visitor is. That is why every place snaps to a big city, and why the file
stays root-only.

The earlier version used only the browser's time zone, to avoid hosting a third party's data. The founder asked for the
map, and the time zone cannot place a dot: Asia/Kolkata covers all of India. The time zone list stays on the page.

## Consequences
- The site now sends one small request per page open and one per minute while open. A failure is dropped silently, so
  counting can never break the page.
- The numbers undercount people who block the request or run scripts off, and people behind one shared address with the
  same browser, who count as one. They overcount people on several networks.
- Someone who learns the private path can turn sign-in off by spending the 50 wrong PINs; changing the PIN on the server
  turns it back on.
- The code is public, so the counting method can be checked. The private path and the PIN are not public.
- A city is only as right as DB-IP's free database. It places a mobile network's address at the network's gateway, which
  can be another city. Snapping moves a remote visitor further still, to the nearest big city. The page calls places
  approximate.
- The city data lives in `server/.state/geo`, outside the repo, and is refreshed by hand: run `scripts/geo-update.sh`
  and restart the server. An old file keeps working; its places slowly drift.
- Opens from before the city lookup was turned on have no place, and cannot get one: their addresses were never kept.
