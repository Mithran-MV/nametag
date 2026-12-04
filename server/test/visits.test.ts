import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { HttpError, requestUrl, sendJson } from "../src/http.ts";
import type { Place } from "../src/geo.ts";
import { browserOf, cleanPath, configProblem, deviceOf, floodKey, isBot, LIVE_MS, MAX_WRONG_PINS, osOf, placeKey, referrerHost, summarize, Visits, type Caps, type Visit, type VisitsOptions } from "../src/visits.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const PATH = "/v-0123456789abcdef0123";
const PIN = "4821";
const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const EDGE_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const HEADLESS = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36";

function fresh(now: () => number, opts: { pin?: string; path?: string; caps?: Caps; geo?: VisitsOptions["geo"] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "nametag-visits-"));
  return { dir, v: new Visits({ dir, pin: "pin" in opts ? opts.pin : PIN, path: "path" in opts ? opts.path : PATH, now, caps: opts.caps, geo: opts.geo }) };
}

test("the user agent gives the device, browser and system; an iPad asking for the desktop site is a tablet", () => {
  assert.deepEqual([deviceOf(CHROME_MAC), browserOf(CHROME_MAC), osOf(CHROME_MAC)], ["desktop", "Chrome", "macOS"]);
  assert.deepEqual([deviceOf(SAFARI_IPHONE), browserOf(SAFARI_IPHONE), osOf(SAFARI_IPHONE)], ["phone", "Safari", "iOS"]);
  assert.deepEqual([deviceOf(ANDROID_CHROME), osOf(ANDROID_CHROME)], ["phone", "Android"]);
  assert.equal(deviceOf(ANDROID_TABLET), "tablet");
  assert.deepEqual([browserOf(EDGE_WIN), osOf(EDGE_WIN)], ["Edge", "Windows"]);
  assert.deepEqual([browserOf(FIREFOX_LINUX), osOf(FIREFOX_LINUX)], ["Firefox", "Linux"]);
  assert.equal(browserOf(CHROME_MAC, true), "Brave", "Brave says so only in navigator.brave");
  assert.deepEqual([deviceOf(CHROME_MAC, true), osOf(CHROME_MAC, true)], ["tablet", "iPadOS"]);
});

test("bots, scripts and automated browsers are told apart from people", () => {
  for (const ua of [HEADLESS, "Googlebot/2.1 (+http://www.google.com/bot.html)", "curl/8.7.1", "python-requests/2.32", "node-fetch", "", "  "]) assert.ok(isBot(ua), ua);
  for (const ua of [CHROME_MAC, SAFARI_IPHONE, ANDROID_CHROME, EDGE_WIN, FIREFOX_LINUX]) assert.ok(!isBot(ua), ua);
});

test("paths and referrers are cleaned; anything odd is dropped", () => {
  assert.equal(cleanPath("/app/swap/"), "/app/swap");
  assert.equal(cleanPath("/"), "/");
  assert.equal(cleanPath("/agent/steady.nametag.eth"), "/agent/steady.nametag.eth");
  assert.equal(cleanPath("/agent/caf%C3%A9"), "/agent/caf%C3%A9", "a browser sends other characters percent-encoded");
  for (const p of ["app", "/a?b=1", "/a#x", "/a b", "/a\u202Eb", "/<b>", `/${"x".repeat(120)}`, 7, undefined]) assert.equal(cleanPath(p), null, String(p));
  assert.equal(referrerHost("https://www.ethglobal.com/showcase/x", "nametag.hacklabs.in"), "ethglobal.com");
  assert.equal(referrerHost("https://nametag.hacklabs.in/app", "nametag.hacklabs.in"), undefined, "our own pages are not a source");
  assert.equal(referrerHost("javascript:alert(1)", "h"), undefined);
  assert.equal(referrerHost("not a url", "h"), undefined);
});

test("the count is off unless both the PIN and a long private path are set", () => {
  assert.match(configProblem(undefined, PATH) ?? "", /NAMETAG_VISITS_PIN/);
  assert.match(configProblem(PIN, undefined) ?? "", /NAMETAG_VISITS_PATH/);
  assert.match(configProblem(PIN, "/stats") ?? "", /16 to 64/);
  assert.match(configProblem("12", PATH) ?? "", /4 to 64/);
  assert.equal(configProblem(PIN, PATH), null);
  const { v } = fresh(() => 0, { pin: undefined });
  assert.equal(v.enabled, false);
  assert.equal(v.record({ k: "open", p: "/" }, { ip: "1.2.3.4", ua: CHROME_MAC, admin: false }), "skipped");
});

test("an open is kept on disk without the address; a heartbeat only marks the visitor as here now", () => {
  let t = 1_796_400_000_000;
  const { dir, v } = fresh(() => t);
  const ctx = { ip: "203.0.113.9", ua: SAFARI_IPHONE, host: "nametag.hacklabs.in", admin: false };
  assert.equal(v.record({ k: "open", p: "/", r: "https://ethglobal.com/x", z: "Asia/Kolkata", l: "en-IN" }, ctx), "open");
  assert.equal(v.record({ k: "beat", p: "/" }, ctx), "beat");
  const file = readFileSync(join(dir, "visits.jsonl"), "utf8");
  assert.equal(file.trim().split("\n").length, 1, "the heartbeat is not written");
  assert.ok(!file.includes("203.0.113"), "no IP address on disk");
  const row = JSON.parse(file) as Visit;
  assert.deepEqual({ ...row, v: "-" }, { t, v: "-", p: "/", d: "phone", b: "Safari", o: "iOS", z: "Asia/Kolkata", l: "en-IN", r: "ethglobal.com" });
  assert.match(row.v, /^[0-9a-f]{16}$/);
  assert.equal(v.visitorId("203.0.113.9", SAFARI_IPHONE), row.v, "the same network and browser is the same visitor");
  assert.notEqual(v.visitorId("203.0.113.10", SAFARI_IPHONE), row.v);

  // A restart reads the file back, with the same salt, so the visitor is still the same one.
  t += MIN;
  const again = new Visits({ dir, pin: PIN, path: PATH, now: () => t });
  assert.equal(again.visitorId("203.0.113.9", SAFARI_IPHONE), row.v);
  assert.equal(again.summary().all.opens, 1);
});

test("bots, automated browsers, the signed-in founder and bad input are not counted", () => {
  const { v } = fresh(() => 1_796_400_000_000);
  const base = { ip: "203.0.113.9", ua: CHROME_MAC, admin: false };
  assert.equal(v.record({ k: "open", p: "/" }, { ...base, ua: HEADLESS }), "skipped");
  assert.equal(v.record({ k: "open", p: "/", wd: true }, base), "skipped");
  assert.equal(v.record({ k: "open", p: "/" }, { ...base, admin: true }), "skipped");
  assert.equal(v.record({ k: "open", p: "nope" }, base), "skipped");
  assert.equal(v.record({ k: "hello", p: "/" }, base), "skipped");
  const r = v.record({ k: "open", p: "/", z: "../../etc", l: "<script>" }, base);
  assert.equal(r, "open");
  const s = v.summary();
  assert.equal(s.all.opens, 1);
  assert.deepEqual(s.zones, [{ key: "Unknown", n: 1 }], "a time zone that is not one is dropped");
  assert.deepEqual(s.languages, [{ key: "Unknown", n: 1 }]);
});

test("the summary counts today and the week in India time, returning visitors, and who is here now", () => {
  // 2026-12-04 18:30 UTC is 2026-12-05 00:00 in India: an open at 18:00 UTC is "yesterday" there.
  const now = Date.parse("2026-12-04T20:00:00Z");
  const v = (t: string, id: string, p = "/"): Visit => ({ t: Date.parse(t), v: id, p, d: "desktop", b: "Chrome", o: "macOS" });
  const visits = [
    v("2026-11-01T10:00:00Z", "aaaa000000000000"), // outside the week and the 30-day series
    v("2026-12-01T10:00:00Z", "aaaa000000000000"),
    v("2026-12-04T18:00:00Z", "bbbb000000000000", "/app"),
    v("2026-12-04T19:00:00Z", "aaaa000000000000"),
    v("2026-12-04T19:30:00Z", "cccc000000000000", "/classic"),
  ];
  const live = new Map([
    ["aaaa000000000000", { at: now - 30_000, p: "/" }],
    ["bbbb000000000000", { at: now - LIVE_MS - 1, p: "/app" }],
  ]);
  const s = summarize(visits, live, now);
  assert.deepEqual(s.today, { opens: 2, visitors: 2 });
  assert.deepEqual(s.week, { opens: 4, visitors: 3 });
  assert.deepEqual(s.all, { opens: 5, visitors: 3, returning: 1 });
  assert.equal(s.series.length, 30);
  assert.equal(s.series.at(-1)?.date, "2026-12-05");
  assert.deepEqual(s.series.at(-1), { date: "2026-12-05", opens: 2, visitors: 2 });
  assert.deepEqual(s.liveNow, { visitors: 1, paths: [{ key: "/", n: 1 }] });
  assert.deepEqual(s.paths[0], { key: "/", n: 3 });
  assert.equal(s.recent[0].p, "/classic");
  assert.equal(s.recent[0].first, true);
  assert.equal(s.recent.find((r) => r.t === Date.parse("2026-12-04T19:00:00Z"))?.first, false);
  assert.equal(s.since, Date.parse("2026-11-01T10:00:00Z"));
});

test("an open keeps the city its address gives and never the address; a heartbeat reuses its visitor's city", () => {
  let t = Date.parse("2026-12-04T10:00:00Z");
  const asked: string[] = [];
  const CHENNAI: Place = { city: "Chennai", cc: "IN", lat: 13.0878, lon: 80.2785 };
  const geo = { lookup: (ip: string) => (asked.push(ip), ip === "81.2.69.7" ? CHENNAI : undefined) };
  const { dir, v } = fresh(() => t, { geo });
  const ctx = (ip: string, extra: Partial<{ ua: string; admin: boolean }> = {}) => ({ ip, ua: CHROME_MAC, host: "nametag.hacklabs.in", admin: false, ...extra });

  assert.equal(v.record({ k: "open", p: "/" }, ctx("81.2.69.7")), "open");
  t += 60_000;
  assert.equal(v.record({ k: "beat", p: "/" }, ctx("81.2.69.7")), "beat");
  assert.deepEqual(asked, ["81.2.69.7"], "the heartbeat reused the city from the open");
  v.record({ k: "open", p: "/app" }, ctx("2001:db8:1:2::/64", { ua: SAFARI_IPHONE }));
  v.record({ k: "beat", p: "/app" }, ctx("2001:db8:1:2::/64", { ua: SAFARI_IPHONE }));
  v.record({ k: "open", p: "/" }, ctx("81.2.69.7", { ua: HEADLESS }));
  v.record({ k: "open", p: "/" }, ctx("81.2.69.7", { admin: true }));
  assert.deepEqual(asked, ["81.2.69.7", "2001:db8:1:2::/64"], "an unplaced visitor's heartbeat, bots and the signed-in founder are not looked up");

  const file = readFileSync(join(dir, "visits.jsonl"), "utf8");
  assert.ok(!file.includes("81.2.69") && !file.includes("2001:db8"), "no address in the file");
  const [first, second] = file.trim().split("\n").map((l) => JSON.parse(l) as Visit);
  assert.deepEqual([first.ci, first.cc, first.la, first.lo], ["Chennai", "IN", 13.0878, 80.2785]);
  assert.equal(second.ci, undefined, "an address the lookup cannot place keeps no place");

  const s = v.summary();
  assert.equal(s.cityLookup, true);
  assert.deepEqual(s.places, [{ city: "Chennai", cc: "IN", lat: 13.0878, lon: 80.2785, opens: 1, visitors: 1, last: Date.parse("2026-12-04T10:00:00Z"), here: 1 }]);
  assert.deepEqual([s.recent[0].ci, s.recent[1].ci, s.recent[1].cc], [null, "Chennai", "IN"]);
  assert.equal(fresh(() => t).v.summary().cityLookup, false);

  // An open past a cap is not stored, so it is not looked up either.
  const capped = fresh(() => t, { geo, caps: { perDay: 100, perVisitorDay: 1, kept: 100 } }).v;
  asked.length = 0;
  capped.record({ k: "open", p: "/" }, ctx("81.2.69.8"));
  assert.equal(capped.record({ k: "open", p: "/" }, ctx("81.2.69.8")), "capped");
  assert.deepEqual(asked, ["81.2.69.8"]);
});

test("places count each visitor once per city, most visitors first, with who is there now", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const at = (h: number, id: string, ci: string, cc: string, la: number, lo: number): Visit => ({ t: now - h * 3_600_000, v: id, p: "/", d: "phone", b: "Chrome", o: "Android", ci, cc, la, lo });
  const visits = [
    at(5, "a000000000000000", "Berlin", "DE", 52.52, 13.405),
    at(4, "b000000000000000", "Chennai", "IN", 13.0878, 80.2785),
    at(3, "b000000000000000", "Chennai", "IN", 13.0878, 80.2785),
    at(2, "c000000000000000", "Chennai", "IN", 13.0878, 80.2785),
    at(2, "e000000000000000", "Aurora", "US", 39.7294, -104.8319), // Colorado
    at(2, "f000000000000000", "Aurora", "US", 41.7606, -88.3201), // Illinois: same name, another city
    { t: now - 3_600_000, v: "d000000000000000", p: "/", d: "desktop", b: "Safari", o: "macOS" } as Visit,
  ];
  const live = new Map([
    ["c000000000000000", { at: now - 10_000, p: "/", g: placeKey("Chennai", "IN", 13.0878, 80.2785) }],
    ["a000000000000000", { at: now - LIVE_MS - 1, p: "/", g: placeKey("Berlin", "DE", 52.52, 13.405) }],
  ]);
  const s = summarize(visits, live, now);
  assert.deepEqual(
    s.places.map((p) => [p.city, p.visitors, p.opens, p.here]),
    [["Chennai", 2, 3, 1], ["Aurora", 1, 1, 0], ["Aurora", 1, 1, 0], ["Berlin", 1, 1, 0]],
  );
  assert.equal(s.places[0].last, now - 2 * 3_600_000);
});

test("opens older than the keeping window are dropped when the file is read", () => {
  let t = Date.parse("2026-12-04T00:00:00Z");
  const { dir, v } = fresh(() => t);
  v.record({ k: "open", p: "/" }, { ip: "1.1.1.1", ua: CHROME_MAC, admin: false });
  t += 121 * DAY;
  const later = new Visits({ dir, pin: PIN, path: PATH, now: () => t });
  assert.equal(later.summary().all.opens, 0);
  assert.equal(readFileSync(join(dir, "visits.jsonl"), "utf8"), "");
});

test("the PIN signs a browser in; five wrong PINs lock the address out before the PIN is even checked", () => {
  let t = 1_796_400_000_000;
  const { dir, v } = fresh(() => t);
  assert.equal(v.login("0000", "9.9.9.9"), null);
  const token = v.login(PIN, "9.9.9.9");
  assert.ok(token);
  assert.equal(v.isAdmin(`other=1; nt_visits=${token}`), true);
  assert.equal(v.isAdmin(`nt_visits=${token}x`), false);
  assert.equal(v.isAdmin(`nt_visits=${token!.replace(/^\d/, "9")}`), false, "a changed expiry breaks the signature");
  assert.equal(v.isAdmin(undefined), false);

  for (let i = 0; i < 5; i++) assert.equal(v.login(`000${i}`, "6.6.6.6"), null);
  assert.throws(() => v.login(PIN, "6.6.6.6"), (e) => e instanceof HttpError && e.status === 429, "locked out, even with the right PIN");
  const restarted = new Visits({ dir, pin: PIN, path: PATH, now: () => t });
  assert.throws(() => restarted.login(PIN, "6.6.6.6"), (e) => e instanceof HttpError && e.status === 429, "a restart does not lift the lock");
  assert.ok(v.login(PIN, "7.7.7.7"), "another address is not locked");
  t += 15 * MIN + 1;
  assert.ok(v.login(PIN, "6.6.6.6"), "the lock lifts after 15 minutes");

  t += 31 * DAY;
  assert.equal(v.isAdmin(`nt_visits=${token}`), false, "a session ends after 30 days");
});

test("after 50 wrong PINs from anyone, sign-in stays off, across restarts, until the PIN changes", () => {
  const t = 1_796_400_000_000;
  const { dir, v } = fresh(() => t);
  for (let i = 0; i < MAX_WRONG_PINS; i++) assert.equal(v.login("0000", `10.0.${Math.floor(i / 4)}.${i % 4}`), null, "four per address stays under its lock");
  assert.throws(() => v.login(PIN, "192.0.2.1"), (e) => e instanceof HttpError && e.status === 429 && /NAMETAG_VISITS_PIN/.test(e.message));
  const restarted = new Visits({ dir, pin: PIN, path: PATH, now: () => t });
  assert.throws(() => restarted.login(PIN, "192.0.2.1"), (e) => e instanceof HttpError && e.status === 429);
  const changed = new Visits({ dir, pin: "8086", path: PATH, now: () => t });
  assert.ok(changed.login("8086", "192.0.2.1"), "a new PIN turns sign-in back on");
  assert.equal(statSync(join(dir, "visits-signin.json")).mode & 0o777, 0o600);
});

test("signing out signs every browser out", () => {
  const { v } = fresh(() => 1_796_400_000_000);
  const a = v.login(PIN, "9.9.9.9");
  const b = v.login(PIN, "9.9.9.9");
  assert.equal(v.isAdmin(`nt_visits=${a}`), true);
  v.logoutEverywhere();
  assert.equal(v.isAdmin(`nt_visits=${a}`), false);
  assert.equal(v.isAdmin(`nt_visits=${b}`), false);
  assert.equal(v.isAdmin(`nt_visits=${v.login(PIN, "9.9.9.9")}`), true, "a new sign-in works");
});

test("a flood is capped: opens per day, per visitor and in all; past a cap they are counted, not stored", () => {
  let t = Date.parse("2026-12-04T06:00:00Z");
  const { dir, v } = fresh(() => t, { caps: { perDay: 5, perVisitorDay: 3, kept: 8 } });
  const one = { ip: "203.0.113.9", ua: CHROME_MAC, admin: false };
  assert.deepEqual([1, 2, 3, 4].map(() => v.record({ k: "open", p: "/" }, one)), ["open", "open", "open", "capped"]);
  assert.equal(v.record({ k: "open", p: "/" }, { ...one, ip: "203.0.113.10" }), "open");
  assert.equal(v.record({ k: "open", p: "/" }, { ...one, ip: "203.0.113.11" }), "open");
  assert.equal(v.record({ k: "open", p: "/" }, { ...one, ip: "203.0.113.12" }), "capped", "five a day in all");
  assert.equal(v.record({ k: "beat", p: "/" }, { ...one, ip: "203.0.113.12" }), "beat", "a heartbeat is never stored, so never capped");
  assert.equal(v.summary().capped, 2);
  // A restart the same day keeps the day's count.
  const again = new Visits({ dir, pin: PIN, path: PATH, now: () => t, caps: { perDay: 5, perVisitorDay: 3, kept: 8 } });
  assert.equal(again.record({ k: "open", p: "/" }, { ...one, ip: "203.0.113.13" }), "capped");
  // The next day opens again; the kept total never passes its ceiling for long.
  t += DAY;
  for (let i = 0; i < 5; i++) again.record({ k: "open", p: "/" }, { ...one, ip: `198.51.100.${i}` });
  assert.ok(again.summary().all.opens <= 8 + 1_000);
  const reread = new Visits({ dir, pin: PIN, path: PATH, now: () => t, caps: { perDay: 5, perVisitorDay: 3, kept: 8 } });
  assert.equal(reread.summary().all.opens, 8, "reading the file back keeps only the newest 8");
});

test("the beacon's limit key widens an IPv6 /64 to its /48", () => {
  assert.equal(floodKey("2001:db8:1:2::/64"), "2001:db8:1::/48");
  assert.equal(floodKey("203.0.113.9"), "203.0.113.9");
});

test("state that cannot be read turns the count off instead of stopping the server", () => {
  const dir = mkdtempSync(join(tmpdir(), "nametag-visits-"));
  mkdirSync(join(dir, "visits.jsonl")); // a directory where the file should be
  const v = new Visits({ dir, pin: PIN, path: PATH });
  assert.equal(v.enabled, false);
  assert.match(v.problem ?? "", /could not be read/);
});

test("changing the PIN signs every browser out", () => {
  const { dir, v } = fresh(() => 1_796_400_000_000);
  const token = v.login(PIN, "9.9.9.9");
  const other = new Visits({ dir, pin: "7777", path: PATH, now: () => 1_796_400_000_000 });
  assert.equal(other.isAdmin(`nt_visits=${token}`), false);
});

async function serve(v: Visits): Promise<{ server: Server; origin: string }> {
  const route = v.routes(() => "<html><script nonce=\"__NONCE__\"></script></html>");
  const server = createServer(async (req, res) => {
    const url = requestUrl(req)!;
    try {
      if (await route(req, res, url, "198.51.100.7")) return;
      sendJson(res, 404, { error: "fell through" });
    } catch (e) {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
      sendJson(res, 500, { error: String(e) });
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  return { server, origin: `http://127.0.0.1:${addr.port}` };
}

test("over HTTP: the beacon answers 204, the page is private, the numbers need the PIN", async () => {
  const { v } = fresh(Date.now);
  const { server, origin } = await serve(v);
  try {
    const json = { "content-type": "application/json", "user-agent": CHROME_MAC };
    const beacon = await fetch(`${origin}/api/visit`, { method: "POST", headers: json, body: JSON.stringify({ k: "open", p: "/" }) });
    assert.equal(beacon.status, 204);
    assert.equal((await fetch(`${origin}/api/visit`, { method: "POST", headers: { "user-agent": CHROME_MAC }, body: "{}" })).status, 415);

    const page = await fetch(`${origin}${PATH}`);
    assert.equal(page.status, 200);
    const csp = page.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    assert.ok(nonce && (await page.text()).includes(`nonce="${nonce}"`), "the inline script carries this response's nonce");
    assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.equal((await fetch(`${origin}/v-somethingelse12345678`)).status, 404, "any other path falls through");

    assert.equal((await fetch(`${origin}${PATH}/stats`)).status, 401);
    const wrong = await fetch(`${origin}${PATH}/login`, { method: "POST", headers: json, body: JSON.stringify({ pin: "1111" }) });
    assert.equal(wrong.status, 401);
    const login = await fetch(`${origin}${PATH}/login`, { method: "POST", headers: json, body: JSON.stringify({ pin: PIN }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie") ?? "";
    assert.match(cookie, /^nt_visits=\d+\.[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/);
    const stats = await fetch(`${origin}${PATH}/stats`, { headers: { cookie: cookie.split(";")[0] } });
    assert.equal(stats.status, 200);
    const s = (await stats.json()) as { all: { opens: number } };
    assert.equal(s.all.opens, 1);

    // The signed-in founder's own beacon is not counted.
    await fetch(`${origin}/api/visit`, { method: "POST", headers: { ...json, cookie: cookie.split(";")[0] }, body: JSON.stringify({ k: "open", p: "/app" }) });
    assert.equal(v.summary().all.opens, 1);

    // Signing out without a session changes nothing; with one, it ends every session.
    await fetch(`${origin}${PATH}/logout`, { method: "POST" });
    assert.equal((await fetch(`${origin}${PATH}/stats`, { headers: { cookie: cookie.split(";")[0] } })).status, 200);
    await fetch(`${origin}${PATH}/logout`, { method: "POST", headers: { cookie: cookie.split(";")[0] } });
    assert.equal((await fetch(`${origin}${PATH}/stats`, { headers: { cookie: cookie.split(";")[0] } })).status, 401);
  } finally {
    server.close();
  }
});

test("with the count off, the beacon still answers 204 and the private path is just another path", async () => {
  const { v } = fresh(Date.now, { pin: undefined });
  const { server, origin } = await serve(v);
  try {
    const r = await fetch(`${origin}/api/visit`, { method: "POST", headers: { "content-type": "application/json", "user-agent": CHROME_MAC }, body: JSON.stringify({ k: "open", p: "/" }) });
    assert.equal(r.status, 204);
    assert.equal((await fetch(`${origin}${PATH}`)).status, 404);
    assert.equal(v.summary().all.opens, 0);
  } finally {
    server.close();
  }
});
