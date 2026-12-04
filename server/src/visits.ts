import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";

import type { Route } from "./app.ts";
import type { Place } from "./geo.ts";
import { HttpError, ReadLimiter, readJson, requireJson, sendJson } from "./http.ts";

/**
 * The visit count (ADR-0011): a beacon in the page posts each open to `/api/visit`, and the founder reads the totals on a
 * private page behind a PIN. Both the page's path and the PIN come from the server's env file, never from the repo.
 *
 * What is kept per open: the time, the path, a pseudonymous visitor id, the device, browser and system read from the user
 * agent, the browser's time zone and language, the referring site's host, and the nearest big city (geo.ts). No IP
 * address and no cookie is kept for a visitor: the address is looked up when the beacon arrives and then dropped. The id is a keyed hash of the network address (IPv6 cut to its /64) and the user agent, under a salt that never
 * leaves the server: it stays the same while a visitor keeps that network and browser, which is what "returning" needs.
 * Bots, automated browsers and the founder's own signed-in browser are not counted.
 *
 * Nothing here may take the live server down: opens past the daily caps are not stored, the kept total has a ceiling,
 * and a state file that cannot be read turns the count off instead of failing the start.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Opens older than this are dropped. */
export const KEEP_MS = 120 * DAY;
/** A visitor counts as "here now" for this long after their last open or heartbeat (the page beats every minute). */
export const LIVE_MS = 150_000;
/** The founder's day: "today" and the daily series follow India time. */
export const ZONE = "Asia/Kolkata";
const SESSION_MS = 30 * DAY;
const COOKIE = "nt_visits";
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_LIVE = 5_000;
/** Wrong PINs since the PIN was set, from anyone, after which sign-in stays off until the PIN in the env file changes. */
export const MAX_WRONG_PINS = 50;

/** Caps on what is stored, so a flood cannot fill the disk or the heap. Far above this site's real traffic. */
export type Caps = { perDay: number; perVisitorDay: number; kept: number };
export const CAPS: Caps = { perDay: 3_000, perVisitorDay: 100, kept: 100_000 };

export type Device = "phone" | "tablet" | "desktop";

export type Visit = {
  /** Time, ms. */
  t: number;
  /** Pseudonymous visitor id: 16 hex characters of a keyed hash. */
  v: string;
  /** The page's path, such as "/" or "/app/swap". */
  p: string;
  d: Device;
  /** Browser. */
  b: string;
  /** Operating system. */
  o: string;
  /** IANA time zone, such as "Asia/Kolkata". */
  z?: string;
  /** Language, such as "en-IN". */
  l?: string;
  /** The referring site's host, only on the first open of a visit and only when it is another site. */
  r?: string;
  /** The nearest big city (geo.ts), its country code and its centre: never finer than a city, never the address. */
  ci?: string;
  cc?: string;
  la?: number;
  lo?: number;
};

/** Who is here now: their last open or heartbeat, its page, and their place's key ("" once looked up and not placed). */
export type Live = { at: number; p: string; g?: string };

/** A place's key: its city, country and centre, so two cities of one name stay two places. */
export function placeKey(city: string, cc: string, lat: number, lon: number): string {
  return `${city}|${cc}|${lat}|${lon}`;
}

/** What the page's beacon sends. */
export type Beacon = { k?: unknown; p?: unknown; r?: unknown; z?: unknown; l?: unknown; touch?: unknown; brave?: unknown; wd?: unknown };

const BOT = /bot|crawl|spider|slurp|headless|playwright|puppeteer|selenium|lighthouse|pagespeed|preview|curl|wget|python|go-http|node-fetch|undici|axios|okhttp|java\/|libwww|httpclient|monitor|uptime/i;

export function isBot(ua: string): boolean {
  return ua.trim() === "" || BOT.test(ua);
}

export function deviceOf(ua: string, touch = false): Device {
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "tablet";
  if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) return "phone";
  // iPadOS asks for desktop pages with a Mac user agent; it is the Mac that has a touch screen.
  if (touch && /Macintosh/i.test(ua)) return "tablet";
  return "desktop";
}

export function browserOf(ua: string, brave = false): string {
  if (/EdgA?\/|EdgiOS\//.test(ua)) return "Edge";
  if (/OPR\/|Opera/.test(ua)) return "Opera";
  if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
  if (/Firefox\/|FxiOS\//.test(ua)) return "Firefox";
  if (/CriOS\/|Chrome\/|Chromium\//.test(ua)) return brave ? "Brave" : "Chrome";
  if (/Version\/[\d.]+.*Safari\//.test(ua)) return "Safari";
  return "Other";
}

export function osOf(ua: string, touch = false): string {
  if (/Windows NT/.test(ua)) return "Windows";
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Mac OS X|Macintosh/.test(ua)) return touch ? "iPadOS" : "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return "Other";
}

const ZONE_RE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;
const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
/** A browser's `location.pathname`: URL path characters only (anything else arrives percent-encoded), at most 120. */
const PATH_RE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]{0,119}$/;

/** The path as the page saw it, without a trailing slash; null when it is not a plain path. */
export function cleanPath(p: unknown): string | null {
  if (typeof p !== "string" || !PATH_RE.test(p)) return null;
  return p.replace(/\/+$/, "") || "/";
}

/** The referring site's host, or undefined for none, this site, or anything that is not an http(s) URL. */
export function referrerHost(r: unknown, ownHost: string | undefined): string | undefined {
  if (typeof r !== "string" || r === "" || r.length > 500) return undefined;
  try {
    const u = new URL(r);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const own = (ownHost ?? "").toLowerCase().split(":")[0].replace(/^www\./, "");
    if (!host || host === own || host.length > 100 || !/^[a-z0-9.:[\]-]+$/.test(host)) return undefined;
    return host;
  } catch {
    return undefined;
  }
}

/** The beacon's rate-limit key: an IPv4 address as is, an IPv6 /64 widened to its /48, which one tunnel hands out whole. */
export function floodKey(ip: string): string {
  const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4}):([0-9a-f]{1,4}):[0-9a-f]{1,4}::\/64$/i.exec(ip);
  return m ? `${m[1]}:${m[2]}:${m[3]}::/48` : ip;
}

function dayFormat(zone: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (t: number) => f.format(t);
}

type Count = { key: string; n: number };

function top(counts: Map<string, number>, limit: number): Count[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key, n]) => ({ key, n }));
}

export type Summary = ReturnType<typeof summarize>;

/**
 * Totals for the private page. Devices, browsers, systems, zones and languages count each visitor once, by their latest
 * open. Places count each visitor once per city, and carry the city's centre for the map.
 */
export function summarize(visits: Visit[], live: Map<string, Live>, now: number, zone = ZONE, capped = 0, cityLookup = false) {
  const day = dayFormat(zone);
  const today = day(now);
  const week = now - 7 * DAY;
  const days: string[] = [];
  for (let i = 29; i >= 0; i--) days.push(day(now - i * DAY));
  // Around a daylight-saving change two steps can land on one date; keep each date once.
  const series = [...new Set(days)].map((date) => ({ date, opens: 0, visitors: new Set<string>() }));
  const byDate = new Map(series.map((s) => [s.date, s]));

  const all = new Set<string>();
  const todaySet = new Set<string>();
  const weekSet = new Set<string>();
  let todayOpens = 0;
  let weekOpens = 0;
  const seenDays = new Map<string, Set<string>>();
  const firstSeen = new Map<string, number>();
  const latest = new Map<string, Visit>();
  const paths = new Map<string, number>();
  const refs = new Map<string, number>();
  const places = new Map<string, { city: string; cc: string; lat: number; lon: number; opens: number; visitors: Set<string>; last: number }>();

  for (const v of visits) {
    const date = day(v.t);
    all.add(v.v);
    if (date === today) {
      todayOpens++;
      todaySet.add(v.v);
    }
    if (v.t > week) {
      weekOpens++;
      weekSet.add(v.v);
    }
    const s = byDate.get(date);
    if (s) {
      s.opens++;
      s.visitors.add(v.v);
    }
    const ds = seenDays.get(v.v) ?? new Set<string>();
    ds.add(date);
    seenDays.set(v.v, ds);
    if (!firstSeen.has(v.v)) firstSeen.set(v.v, v.t);
    latest.set(v.v, v);
    paths.set(v.p, (paths.get(v.p) ?? 0) + 1);
    if (v.r) refs.set(v.r, (refs.get(v.r) ?? 0) + 1);
    if (typeof v.ci === "string" && typeof v.cc === "string" && typeof v.la === "number" && typeof v.lo === "number") {
      const k = placeKey(v.ci, v.cc, v.la, v.lo);
      const pl = places.get(k) ?? { city: v.ci, cc: v.cc, lat: v.la, lon: v.lo, opens: 0, visitors: new Set<string>(), last: 0 };
      pl.opens++;
      pl.visitors.add(v.v);
      pl.last = Math.max(pl.last, v.t);
      places.set(k, pl);
    }
  }

  const tally = (pick: (v: Visit) => string | undefined) => {
    const m = new Map<string, number>();
    for (const v of latest.values()) {
      const k = pick(v) ?? "Unknown";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };

  const here = [...live.entries()].filter(([, x]) => now - x.at <= LIVE_MS);
  const herePaths = new Map<string, number>();
  const herePlaces = new Map<string, number>();
  for (const [, x] of here) {
    herePaths.set(x.p, (herePaths.get(x.p) ?? 0) + 1);
    if (x.g) herePlaces.set(x.g, (herePlaces.get(x.g) ?? 0) + 1);
  }

  return {
    now,
    zone,
    since: visits[0]?.t ?? null,
    keptDays: KEEP_MS / DAY,
    /** Opens not stored since the server started, because a daily cap was full: a sign of a flood. */
    capped,
    liveNow: { visitors: here.length, paths: top(herePaths, 8) },
    today: { opens: todayOpens, visitors: todaySet.size },
    week: { opens: weekOpens, visitors: weekSet.size },
    all: { opens: visits.length, visitors: all.size, returning: [...seenDays.values()].filter((s) => s.size >= 2).length },
    series: series.map((s) => ({ date: s.date, opens: s.opens, visitors: s.visitors.size })),
    paths: top(paths, 12),
    referrers: top(refs, 10),
    devices: top(tally((v) => v.d), 3),
    browsers: top(tally((v) => v.b), 8),
    systems: top(tally((v) => v.o), 8),
    zones: top(tally((v) => v.z), 10),
    languages: top(tally((v) => v.l), 8),
    /** Whether the server has its city data; without it, opens keep no place. */
    cityLookup,
    /** One point per city for the map, most visitors first. `here` counts visitors in that city right now. */
    places: [...places.entries()]
      .map(([k, pl]) => ({ city: pl.city, cc: pl.cc, lat: pl.lat, lon: pl.lon, opens: pl.opens, visitors: pl.visitors.size, last: pl.last, here: herePlaces.get(k) ?? 0 }))
      .sort((a, b) => b.visitors - a.visitors || b.opens - a.opens || a.city.localeCompare(b.city))
      .slice(0, 500),
    recent: visits
      .slice(-60)
      .reverse()
      .map((v) => ({ t: v.t, p: v.p, d: v.d, b: v.b, o: v.o, z: v.z ?? null, ci: v.ci ?? null, cc: v.cc ?? null, r: v.r ?? null, id: v.v.slice(0, 6), first: firstSeen.get(v.v) === v.t })),
  };
}

export type VisitsOptions = {
  /** Directory for visits.jsonl, the salt and the sign-in state; server/.state on the server. */
  dir: string;
  /** From NAMETAG_VISITS_PIN. The count is off without it. */
  pin?: string;
  /** From NAMETAG_VISITS_PATH: the private page's path, such as "/v-<random>". The count is off without it. */
  path?: string;
  now?: () => number;
  caps?: Caps;
  /** The city lookup (geo.ts). Without it, opens keep no place. */
  geo?: { lookup(ip: string): Place | undefined } | null;
};

const PRIVATE_PATH_RE = /^\/[A-Za-z0-9_-]{16,64}$/;

/** Why the count is off, or null when it is on. */
export function configProblem(pin: string | undefined, path: string | undefined): string | null {
  if (!pin || !path) return "set NAMETAG_VISITS_PIN and NAMETAG_VISITS_PATH to turn it on";
  if (pin.length < 4 || pin.length > 64) return "NAMETAG_VISITS_PIN must be 4 to 64 characters";
  if (!PRIVATE_PATH_RE.test(path)) return "NAMETAG_VISITS_PATH must be '/' and 16 to 64 letters, digits, '-' or '_'";
  return null;
}

/** Sign-in state kept on disk, so a restart does not reset it. `pin` is a tag of the PIN it belongs to. */
type Locks = { pin: string; wrong: number; gen: number; ip: Record<string, number[]> };

export class Visits {
  enabled: boolean;
  problem: string | null;
  private visits: Visit[] = [];
  private live = new Map<string, Live>();
  private readonly file: string;
  private readonly locksFile: string;
  private salt: Buffer = Buffer.alloc(32);
  private locks: Locks = { pin: "", wrong: 0, gen: 0, ip: {} };
  private readonly now: () => number;
  private readonly caps: Caps;
  private readonly beacons = new ReadLimiter(60, MINUTE);
  private capDay = -1;
  private capOpens = 0;
  private capPerVisitor = new Map<string, number>();
  private capped = 0;
  private writeFailed = false;
  private cache: { at: number; value: Summary } | null = null;

  constructor(private readonly opts: VisitsOptions) {
    this.now = opts.now ?? Date.now;
    this.caps = opts.caps ?? CAPS;
    this.problem = configProblem(opts.pin, opts.path);
    this.enabled = this.problem === null;
    this.file = join(opts.dir, "visits.jsonl");
    this.locksFile = join(opts.dir, "visits-signin.json");
    if (!this.enabled) return;
    try {
      mkdirSync(opts.dir, { recursive: true });
      this.salt = this.loadSalt(join(opts.dir, "visits-salt"));
      this.loadLocks();
      this.load();
    } catch (e) {
      // The count is a side feature: it must never stop the live page from starting.
      this.enabled = false;
      this.problem = `the state in ${opts.dir} could not be read (${(e as Error).message})`;
    }
  }

  private loadSalt(file: string): Buffer {
    if (existsSync(file)) {
      const hex = readFileSync(file, "utf8").trim();
      if (/^[0-9a-f]{64}$/.test(hex)) return Buffer.from(hex, "hex");
    }
    const salt = randomBytes(32);
    writeFileSync(file, salt.toString("hex"), { mode: 0o600 });
    chmodSync(file, 0o600);
    return salt;
  }

  private pinTag(): string {
    return this.mac(`pintag|${this.opts.pin}`).toString("hex").slice(0, 16);
  }

  private loadLocks() {
    const tag = this.pinTag();
    let saved: Partial<Locks> = {};
    if (existsSync(this.locksFile)) {
      try {
        saved = JSON.parse(readFileSync(this.locksFile, "utf8")) as Partial<Locks>;
      } catch {
        saved = { wrong: MAX_WRONG_PINS }; // unreadable sign-in state fails closed: change the PIN to reset it
      }
    }
    const samePin = saved.pin === tag || saved.pin === undefined;
    this.locks = {
      pin: tag,
      wrong: samePin && typeof saved.wrong === "number" ? saved.wrong : 0,
      gen: typeof saved.gen === "number" ? saved.gen : 0,
      ip: samePin && saved.ip && typeof saved.ip === "object" ? saved.ip : {},
    };
    this.saveLocks();
  }

  private saveLocks() {
    const since = this.now() - 15 * MINUTE;
    for (const [k, v] of Object.entries(this.locks.ip)) {
      const kept = Array.isArray(v) ? v.filter((t) => typeof t === "number" && t > since) : [];
      if (kept.length) this.locks.ip[k] = kept;
      else delete this.locks.ip[k];
    }
    const tmp = `${this.locksFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.locks), { mode: 0o600 });
    renameSync(tmp, this.locksFile);
  }

  private load() {
    if (!existsSync(this.file)) return;
    if (statSync(this.file).size > MAX_FILE_BYTES) {
      // Should not happen under the caps; set it aside rather than read it into memory.
      renameSync(this.file, `${this.file}.too-big-${this.now()}`);
      console.error(`visit count: ${this.file} was over ${MAX_FILE_BYTES} bytes; set aside, starting empty`);
      return;
    }
    const since = this.now() - KEEP_MS;
    let dropped = 0;
    for (const line of readFileSync(this.file, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const v = JSON.parse(line) as Visit;
        if (typeof v.t === "number" && typeof v.v === "string" && typeof v.p === "string" && v.t > since) this.visits.push(v);
        else dropped++;
      } catch {
        dropped++; // a line cut short by a crash mid-write
      }
    }
    this.visits.sort((a, b) => a.t - b.t);
    if (this.visits.length > this.caps.kept) {
      dropped += this.visits.length - this.caps.kept;
      this.visits = this.visits.slice(-this.caps.kept);
    }
    if (dropped) this.rewrite();
    // Today's caps carry over a restart.
    const today = Math.floor(this.now() / DAY);
    this.capDay = today;
    for (const v of this.visits) {
      if (Math.floor(v.t / DAY) !== today) continue;
      this.capOpens++;
      this.capPerVisitor.set(v.v, (this.capPerVisitor.get(v.v) ?? 0) + 1);
    }
  }

  private rewrite() {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, this.visits.map((v) => JSON.stringify(v) + "\n").join(""), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  private mac(text: string): Buffer {
    return createHmac("sha256", this.salt).update(text).digest();
  }

  visitorId(ip: string, ua: string): string {
    return this.mac(`visitor|${ip}|${ua}`).toString("hex").slice(0, 16);
  }

  /** Records one beacon. Returns what it did, for tests; the route answers 204 either way. */
  record(body: Beacon, ctx: { ip: string; ua: string; host?: string; admin: boolean }): "open" | "beat" | "skipped" | "capped" {
    if (!this.enabled || ctx.admin || body.wd === true || isBot(ctx.ua)) return "skipped";
    const p = cleanPath(body.p);
    if (!p || (body.k !== "open" && body.k !== "beat")) return "skipped";
    const now = this.now();
    const id = this.visitorId(ctx.ip, ctx.ua);
    if (this.live.size >= MAX_LIVE) for (const [k, x] of this.live) if (now - x.at > LIVE_MS) this.live.delete(k);
    const prev = this.live.get(id);
    const here = (g: string | undefined) => {
      if (prev || this.live.size < MAX_LIVE) this.live.set(id, g === undefined ? { at: now, p } : { at: now, p, g });
    };
    // The address is looked up here and goes no further: only the city it gives is kept. A heartbeat reuses what its
    // visitor already has, so a visitor is looked up once while they stay, and an open past a cap is not looked up.
    const lookup = () => {
      const place = this.opts.geo?.lookup(ctx.ip);
      return { place, g: this.opts.geo ? (place ? placeKey(place.city, place.cc, place.lat, place.lon) : "") : undefined };
    };
    if (body.k === "beat") {
      here(prev?.g ?? lookup().g);
      return "beat";
    }

    const day = Math.floor(now / DAY);
    if (day !== this.capDay) {
      this.capDay = day;
      this.capOpens = 0;
      this.capPerVisitor.clear();
    }
    const mine = this.capPerVisitor.get(id) ?? 0;
    if (this.capOpens >= this.caps.perDay || mine >= this.caps.perVisitorDay) {
      here(prev?.g);
      this.capped++;
      return "capped";
    }
    this.capOpens++;
    this.capPerVisitor.set(id, mine + 1);
    const { place, g } = lookup();
    here(g);

    const touch = body.touch === true;
    const v: Visit = { t: now, v: id, p, d: deviceOf(ctx.ua, touch), b: browserOf(ctx.ua, body.brave === true), o: osOf(ctx.ua, touch) };
    if (typeof body.z === "string" && body.z.length <= 40 && ZONE_RE.test(body.z)) v.z = body.z;
    if (typeof body.l === "string" && LANG_RE.test(body.l)) v.l = body.l;
    const r = referrerHost(body.r, ctx.host);
    if (r) v.r = r;
    if (place) Object.assign(v, { ci: place.city, cc: place.cc, la: place.lat, lo: place.lon });
    this.visits.push(v);
    this.cache = null;
    try {
      appendFileSync(this.file, JSON.stringify(v) + "\n", { mode: 0o600 });
      this.writeFailed = false;
    } catch (e) {
      if (!this.writeFailed) console.error(`visit count: could not write ${this.file}: ${(e as Error).message}`);
      this.writeFailed = true; // kept in memory until the next rewrite
    }
    const old = now - KEEP_MS;
    if (this.visits.length > this.caps.kept + 1_000 || this.visits[0].t < old - DAY) {
      this.visits = this.visits.filter((x) => x.t > old).slice(-this.caps.kept);
      try {
        this.rewrite();
      } catch (e) {
        console.error(`visit count: could not rewrite ${this.file}: ${(e as Error).message}`);
      }
    }
    return "open";
  }

  summary(): Summary {
    const now = this.now();
    if (!this.cache || now - this.cache.at > 5_000) this.cache = { at: now, value: summarize(this.visits, this.live, now, ZONE, this.capped, !!this.opts.geo) };
    return this.cache.value;
  }

  private wrongSince(ip: string): number {
    const since = this.now() - 15 * MINUTE;
    return (this.locks.ip[ip] ?? []).filter((t) => t > since).length;
  }

  /**
   * Checks a PIN in constant time. It refuses before looking at the PIN once 5 wrong PINs came from this address in 15
   * minutes, or MAX_WRONG_PINS from anyone since the PIN was set; the second only ends when the PIN in the env file
   * changes. Both are kept on disk, so a restart resets neither.
   */
  login(pin: unknown, ip: string): string | null {
    if (!this.enabled) return null;
    if (this.locks.wrong >= MAX_WRONG_PINS)
      throw new HttpError(429, "Sign-in is off after too many wrong PINs. Change NAMETAG_VISITS_PIN on the server to turn it back on.");
    if (this.wrongSince(ip) >= 5) throw new HttpError(429, "Too many wrong PINs from here. Wait 15 minutes and try again.");
    const given = typeof pin === "string" ? pin.slice(0, 64) : "";
    if (!timingSafeEqual(this.mac(`pin|${given}`), this.mac(`pin|${this.opts.pin}`))) {
      this.locks.wrong++;
      this.locks.ip[ip] = [...(this.locks.ip[ip] ?? []), this.now()];
      if (Object.keys(this.locks.ip).length > 10_000) this.locks.ip = { [ip]: this.locks.ip[ip] };
      this.saveLocks();
      return null;
    }
    const exp = this.now() + SESSION_MS;
    return `${exp}.${this.sessionMac(exp)}`;
  }

  /** Signs every browser out: sessions carry the generation, and this moves it on. */
  logoutEverywhere() {
    this.locks.gen++;
    this.saveLocks();
  }

  /** A session is tied to the PIN and the sign-out generation: changing either signs every browser out. */
  private sessionMac(exp: number): string {
    return this.mac(`session|${exp}|${this.locks.gen}|${this.opts.pin}`).toString("base64url");
  }

  isAdmin(cookieHeader: string | undefined): boolean {
    if (!this.enabled || !cookieHeader) return false;
    const raw = cookieHeader
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    const m = raw ? /^(\d{10,16})\.([A-Za-z0-9_-]{43})$/.exec(raw) : null;
    if (!m) return false;
    const exp = Number(m[1]);
    if (exp <= this.now()) return false;
    const want = Buffer.from(this.sessionMac(exp));
    const got = Buffer.from(m[2]);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  routes(page: () => string): Route {
    const base = this.opts.path ?? "";
    return async (req, res, url, ip) => {
      if (url.pathname === "/api/visit") {
        if (req.method !== "POST") throw new HttpError(405, "POST only");
        requireJson(req);
        this.beacons.check(floodKey(ip));
        const body = (await readJson(req, 2048)) as Beacon | undefined;
        if (body && typeof body === "object")
          this.record(body, { ip, ua: String(req.headers["user-agent"] ?? "").slice(0, 400), host: req.headers.host, admin: this.isAdmin(req.headers.cookie) });
        res.writeHead(204, { "cache-control": "no-store" });
        res.end();
        return true;
      }
      if (!this.enabled || (url.pathname !== base && !url.pathname.startsWith(base + "/"))) return false;
      const sub = url.pathname.slice(base.length).replace(/\/+$/, "");
      if (sub === "" && (req.method === "GET" || req.method === "HEAD")) {
        sendPage(res, page());
        return true;
      }
      if (sub === "/login" && req.method === "POST") {
        requireJson(req);
        const body = (await readJson(req, 1024)) as { pin?: unknown } | undefined;
        const token = this.login(body?.pin, ip);
        if (!token) {
          sendJson(res, 401, { error: "That PIN is not right." });
          return true;
        }
        res.setHeader("set-cookie", `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Strict`);
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (sub === "/logout" && req.method === "POST") {
        // Only a signed-in browser can sign everyone out; anyone else just loses a cookie they did not have.
        if (this.isAdmin(req.headers.cookie)) this.logoutEverywhere();
        res.setHeader("set-cookie", `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (sub === "/stats" && req.method === "GET") {
        if (!this.isAdmin(req.headers.cookie)) throw new HttpError(401, "Enter the PIN first.");
        sendJson(res, 200, this.summary());
        return true;
      }
      throw new HttpError(404, "not found");
    };
  }
}

/** The map library's stylesheet. The page pins it by hash too; naming the one file here covers browsers that skip a nonce on a link. */
const LEAFLET_CSS = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";

/**
 * The private page: no caching, no indexing, no framing, and only scripts carrying the response's nonce may run: its own,
 * and the map library it adds after sign-in (pinned by hash). Map tiles come from OpenStreetMap.
 */
function sendPage(res: ServerResponse, template: string): void {
  const nonce = randomBytes(16).toString("base64");
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-robots-tag": "noindex, nofollow",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' ${LEAFLET_CSS}; connect-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  });
  res.end(template.replaceAll("__NONCE__", nonce));
}
