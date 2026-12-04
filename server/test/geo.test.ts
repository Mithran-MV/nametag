import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { type BigCity, Geo, GEO_CITIES, GEO_DB, ipBytes, km, MmdbFile, parseCities, snapPlace } from "../src/geo.ts";

/*
 * A small MaxMind DB writer, written from the published format spec, so the reader is checked against files whose every
 * byte the test chose: each record size, IPv4 under an IPv6 tree, pointers of two sizes, and every data type the reader
 * decodes. The server reads DB-IP's real file the same way; scripts/geo-update.sh checks a known address in it.
 */

class Ptr {
  /** `wide` forces the 4-byte form, which the format allows for any offset. */
  constructor(
    readonly to: number,
    readonly wide = false,
  ) {}
}

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "nametag-geo-"));
  made.push(dir);
  return dir;
}

function head(type: number, size: number): Buffer {
  const ext = type > 7;
  let first = (ext ? 0 : type) << 5;
  let extra: number[] = [];
  if (size < 29) {
    first |= size;
  } else if (size < 285) {
    first |= 29;
    extra = [size - 29];
  } else if (size < 65821) {
    first |= 30;
    extra = [(size - 285) >> 8, (size - 285) & 255];
  } else {
    first |= 31;
    extra = [(size - 65821) >> 16, ((size - 65821) >> 8) & 255, (size - 65821) & 255];
  }
  return Buffer.from([first, ...(ext ? [type - 7] : []), ...extra]);
}

function uintBytes(n: number): number[] {
  const out: number[] = [];
  for (; n > 0; n = Math.floor(n / 256)) out.unshift(n % 256);
  return out;
}

type Int32 = { int32: number };
type U16 = { u16: number };
type F32 = { f32: number };

function enc(v: unknown): Buffer {
  if (v instanceof Ptr) {
    const p = v.to;
    if (v.wide) return Buffer.from([0x20 | (3 << 3), p >>> 24, (p >> 16) & 255, (p >> 8) & 255, p & 255]);
    if (p < 2048) return Buffer.from([0x20 | (p >> 8), p & 255]);
    if (p < 526336) {
      const q = p - 2048;
      return Buffer.from([0x20 | (1 << 3) | (q >> 16), (q >> 8) & 255, q & 255]);
    }
    const q = p - 526336;
    return Buffer.from([0x20 | (2 << 3) | (q >> 24), (q >> 16) & 255, (q >> 8) & 255, q & 255]);
  }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(4, v.length), v]);
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([head(2, b.length), b]);
  }
  if (typeof v === "boolean") return head(14, v ? 1 : 0);
  if (typeof v === "bigint") {
    const hex = v.toString(16);
    const b = v === 0n ? Buffer.alloc(0) : Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex");
    return Buffer.concat([head(9, b.length), b]);
  }
  if (typeof v === "number") {
    if (Number.isInteger(v) && v >= 0) return Buffer.concat([head(6, uintBytes(v).length), Buffer.from(uintBytes(v))]);
    const b = Buffer.alloc(8);
    b.writeDoubleBE(v);
    return Buffer.concat([head(3, 8), b]);
  }
  if (Array.isArray(v)) return Buffer.concat([head(11, v.length), ...v.map(enc)]);
  if (v && typeof v === "object") {
    if ("int32" in v) {
      const b = Buffer.alloc(4);
      b.writeInt32BE((v as Int32).int32);
      return Buffer.concat([head(8, 4), b]);
    }
    if ("u16" in v) return Buffer.concat([head(5, uintBytes((v as U16).u16).length), Buffer.from(uintBytes((v as U16).u16))]);
    if ("f32" in v) {
      const b = Buffer.alloc(4);
      b.writeFloatBE((v as F32).f32);
      return Buffer.concat([head(15, 4), b]);
    }
    const entries = Object.entries(v);
    return Buffer.concat([head(7, entries.length), ...entries.flatMap(([k, x]) => [enc(k), enc(x)])]);
  }
  throw new Error(`cannot encode ${String(v)}`);
}

type TNode = { kids: [TNode | number | null, TNode | number | null] };

function v4bits(cidr: string, under6: boolean): number[] {
  const [ip, len] = cidr.split("/");
  const bits = [...ipBytes(ip)!].flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1)).slice(0, Number(len));
  return under6 ? [...Array<number>(96).fill(0), ...bits] : bits;
}

function v6bits(cidr: string): number[] {
  const [ip, len] = cidr.split("/");
  return [...ipBytes(ip)!].flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1)).slice(0, Number(len));
}

/**
 * Writes a MaxMind DB. `records` follow a filler (3,000 bytes unless set), so a pointer to `shared` needs more than the
 * 1-byte form; a filler past 16 MB makes the tree's records need more than 24 bits.
 */
function writeDb(opts: { recordSize: 24 | 28 | 32; ipVersion: 4 | 6; networks: [string, number][]; records: ((shared: number, earlier: number[], self: number) => unknown)[]; type?: string; filler?: number }): string {
  const filler = enc(Buffer.alloc(opts.filler ?? 3000, 7));
  const sharedAt = filler.length;
  const shared = enc({ iso_code: "IN", names: { en: "India" } });
  const parts = [filler, shared];
  const offsets: number[] = [];
  let at = filler.length + shared.length;
  for (const r of opts.records) {
    const b = enc(r(sharedAt, [...offsets], at));
    offsets.push(at);
    parts.push(b);
    at += b.length;
  }
  const data = Buffer.concat(parts);

  const root: TNode = { kids: [null, null] };
  for (const [cidr, rec] of opts.networks) {
    const bits = cidr.includes(":") ? v6bits(cidr) : v4bits(cidr, opts.ipVersion === 6);
    let n = root;
    for (const b of bits.slice(0, -1)) {
      const k = n.kids[b];
      if (k === null || typeof k === "number") n.kids[b] = { kids: [null, null] };
      n = n.kids[b] as TNode;
    }
    n.kids[bits.at(-1)!] = offsets[rec];
  }
  const nodes: TNode[] = [];
  const index = new Map<TNode, number>();
  const queue = [root];
  while (queue.length) {
    const n = queue.shift()!;
    index.set(n, nodes.length);
    nodes.push(n);
    for (const k of n.kids) if (k && typeof k === "object") queue.push(k);
  }
  const count = nodes.length;
  const value = (k: TNode | number | null) => (k === null ? count : typeof k === "number" ? count + 16 + k : index.get(k)!);
  const tree = Buffer.concat(
    nodes.map((n) => {
      const [l, r] = n.kids.map(value);
      if (opts.recordSize === 24) return Buffer.from([l >> 16, (l >> 8) & 255, l & 255, r >> 16, (r >> 8) & 255, r & 255]);
      if (opts.recordSize === 28) return Buffer.from([(l >> 16) & 255, (l >> 8) & 255, l & 255, ((l >> 24) << 4) | (r >> 24), (r >> 16) & 255, (r >> 8) & 255, r & 255]);
      const b = Buffer.alloc(8);
      b.writeUInt32BE(l, 0);
      b.writeUInt32BE(r, 4);
      return b;
    }),
  );
  const meta = enc({
    node_count: count,
    record_size: { u16: opts.recordSize },
    ip_version: { u16: opts.ipVersion },
    database_type: opts.type ?? "DBIP-City-Lite",
    languages: ["en"],
    binary_format_major_version: { u16: 2 },
    binary_format_minor_version: { u16: 0 },
    build_epoch: 1764547200n,
    description: { en: "test" },
  });
  const file = join(tempDir(), GEO_DB);
  writeFileSync(file, Buffer.concat([tree, Buffer.alloc(16), data, Buffer.from("abcdef4d61784d696e642e636f6d", "hex"), meta]));
  return file;
}

const AVADI = (shared: number) => ({
  city: { names: { en: "Avadi" } },
  country: new Ptr(shared),
  location: { latitude: 13.1147, longitude: 80.1098 },
  subdivisions: [{ names: { en: "Tamil Nadu" } }],
});
const NO_CITY = (shared: number) => ({ country: new Ptr(shared), location: { latitude: 21, longitude: 78 } });
const TYPES = () => ({
  a_long_string_of_more_than_29_characters: "x".repeat(300),
  neg: { int32: -42 },
  small: { u16: 513 },
  big: 2n ** 63n + 5n,
  yes: true,
  no: false,
  f: { f32: 1.5 },
  list: [1, "two", [3]],
  bytes: Buffer.from([1, 2, 3]),
});

test("the reader walks trees of every record size, IPv4 under IPv6, and follows pointers", () => {
  for (const recordSize of [24, 28, 32] as const) {
    const file = writeDb({ recordSize, ipVersion: 6, networks: [["81.2.69.0/24", 0], ["81.2.70.0/23", 1], ["2001:db8::/32", 0], ["10.0.0.0/8", 2]], records: [AVADI, NO_CITY, TYPES] });
    const db = new MmdbFile(file);
    assert.deepEqual({ ...db.meta, nodeCount: 0 }, { nodeCount: 0, recordSize, ipVersion: 6, databaseType: "DBIP-City-Lite", buildEpoch: 1764547200 });
    const hit = db.lookup(ipBytes("81.2.69.160")!);
    assert.deepEqual(JSON.parse(JSON.stringify(hit)), {
      city: { names: { en: "Avadi" } },
      country: { iso_code: "IN", names: { en: "India" } },
      location: { latitude: 13.1147, longitude: 80.1098 },
      subdivisions: [{ names: { en: "Tamil Nadu" } }],
    }, `record size ${recordSize}`);
    assert.equal((db.lookup(ipBytes("81.2.71.255")!) as { location: { latitude: number } }).location.latitude, 21);
    assert.equal(db.lookup(ipBytes("81.2.72.1")!), undefined, "an address outside every network");
    assert.equal(db.lookup(ipBytes("192.168.1.1")!), undefined);
    assert.equal((db.lookup(ipBytes("2001:db8:1:2::/64")!) as { city: { names: { en: string } } }).city.names.en, "Avadi", "an IPv6 /64 key");
    assert.equal(db.lookup(ipBytes("2001:db9::/64")!), undefined);
    db.close();
  }
});

test("records past 2^24 need the split nibble of a 28-bit node, and pointers their 3-byte form", () => {
  for (const recordSize of [28, 32] as const) {
    const file = writeDb({ recordSize, ipVersion: 6, filler: 16_777_300, networks: [["81.2.69.0/24", 0], ["2001:db8::/32", 1]], records: [AVADI, NO_CITY] });
    const db = new MmdbFile(file);
    assert.equal((db.lookup(ipBytes("81.2.69.1")!) as { country: { iso_code: string } }).country.iso_code, "IN", `record size ${recordSize}`);
    assert.equal((db.lookup(ipBytes("2001:db8::/64")!) as { location: { latitude: number } }).location.latitude, 21);
    assert.equal(db.lookup(ipBytes("81.2.68.1")!), undefined);
    db.close();
  }
});

test("the reader decodes every data type the format has", () => {
  const db = new MmdbFile(writeDb({ recordSize: 28, ipVersion: 4, networks: [["10.0.0.0/8", 0]], records: [TYPES] }));
  const r = db.lookup(ipBytes("10.1.2.3")!) as Record<string, unknown>;
  assert.equal(r.a_long_string_of_more_than_29_characters, "x".repeat(300));
  assert.equal(r.neg, -42);
  assert.equal(r.small, 513);
  assert.equal(r.big, 2n ** 63n + 5n);
  assert.equal(r.yes, true);
  assert.equal(r.no, false);
  assert.equal(r.f, 1.5);
  assert.deepEqual(r.list, [1, "two", [3]]);
  assert.deepEqual([...(r.bytes as Buffer)], [1, 2, 3]);
  assert.equal(Object.getPrototypeOf(r), null, "maps have no prototype, so a key cannot reach Object.prototype");
  assert.equal(db.lookup(ipBytes("2001:db8::/64")!), undefined, "an IPv4-only database has no IPv6 answers");
  db.close();
});

test("a broken or hostile record throws in the reader and gives no place, without unbounded work", () => {
  const file = writeDb({
    recordSize: 24,
    ipVersion: 6,
    networks: [["10.0.0.0/16", 0], ["10.1.0.0/16", 1], ["10.2.0.0/16", 2], ["10.3.0.0/16", 3], ["10.4.0.0/16", 5], ["81.2.69.0/24", 6]], // the writer takes networks that do not overlap
    records: [
      (shared) => ({ city: { names: { en: "Avadi" } }, country: new Ptr(shared, true), location: { latitude: 13.1147, longitude: 80.1098 } }),
      () => ({ city: new Ptr(50_000_000) }), // points past the end of the file
      (_s, _e, self) => ({ loop: new Ptr(self) }), // points at itself
      () => ({ s: "y".repeat(70_000) }), // a string longer than any real one
      (shared) => Array.from({ length: 30 }, () => new Ptr(shared)),
      (_s, earlier) => Array.from({ length: 30 }, () => new Ptr(earlier[4])), // 30 x 30 x a map: a pointer bomb
      AVADI,
    ],
  });
  const db = new MmdbFile(file);
  assert.equal((db.lookup(ipBytes("10.0.0.1")!) as { country: { iso_code: string } }).country.iso_code, "IN", "the 4-byte pointer form");
  assert.throws(() => db.lookup(ipBytes("10.1.0.1")!), /outside the file/);
  assert.throws(() => db.lookup(ipBytes("10.2.0.1")!), /nested too deep/);
  assert.throws(() => db.lookup(ipBytes("10.3.0.1")!), /too long/);
  assert.throws(() => db.lookup(ipBytes("10.4.0.1")!), /too large/);
  assert.equal((db.lookup(ipBytes("81.2.69.1")!) as { city: { names: { en: string } } }).city.names.en, "Avadi", "a good record still reads after bad ones");
  db.close();

  writeFileSync(join(file, "..", GEO_CITIES), JSON.stringify([CHENNAI]));
  const { geo } = Geo.open(join(file, ".."));
  for (const ip of ["10.1.0.1", "10.2.0.1", "10.3.0.1", "10.4.0.1"]) assert.equal(geo!.lookup(ip), undefined, ip);
  assert.equal(geo!.lookup("81.2.69.1")?.city, "Chennai");
  geo!.close();
});

test("a file that is not a MaxMind DB is refused", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "junk.mmdb"), Buffer.alloc(5000, 1));
  assert.throws(() => new MmdbFile(join(dir, "junk.mmdb")), /not a MaxMind DB/);
});

test("addresses as the server keys them become bytes; anything else does not", () => {
  assert.deepEqual([...ipBytes("81.2.69.160")!], [81, 2, 69, 160]);
  assert.deepEqual([...ipBytes("2001:db8:1:2::/64")!], [0x20, 0x01, 0x0d, 0xb8, 0, 1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...ipBytes("::1")!].at(-1), 1);
  for (const bad of ["", "unknown", "1.2.3", "300.1.1.1", "::ffff:1.2.3.4", "2001:db8::g", "1.2.3.4; drop"]) assert.equal(ipBytes(bad), null, bad);
});

const CHENNAI: BigCity = ["Chennai", "IN", 13.0878, 80.2785, 4_646_732];
const TAMBARAM: BigCity = ["Tambaram", "IN", 12.9249, 80.1, 174_787];
const VELLORE: BigCity = ["Vellore", "IN", 12.9165, 79.1325, 504_079];

test("a place snaps to a metro within 50 km, else the nearest big city at any distance; never to a village", () => {
  const by = new Map([["IN", [CHENNAI, TAMBARAM, VELLORE]]]);
  assert.ok(km(13.1147, 80.1098, 13.0878, 80.2785) < 20);
  assert.deepEqual(snapPlace("IN", 13.1147, 80.1098, by), { city: "Chennai", cc: "IN", lat: 13.0878, lon: 80.2785 }, "Avadi");
  // Guduvanchery is nearer Tambaram (100k+) but within 50 km of Chennai (1M+): the metro wins.
  assert.ok(km(12.845, 80.06, ...(TAMBARAM.slice(2, 4) as [number, number])) < km(12.845, 80.06, 13.0878, 80.2785));
  assert.equal(snapPlace("IN", 12.845, 80.06, by).city, "Chennai", "Guduvanchery");
  // Chengalpattu is over 50 km from Chennai, so the nearest big city takes it.
  assert.equal(snapPlace("IN", 12.69, 79.98, by).city, "Tambaram", "Chengalpattu");
  // Ooty has no big city within 50 km; it still reads as the nearest one, some 300 km away, never as Ooty.
  assert.deepEqual(snapPlace("IN", 11.4102, 76.7032, by), { city: "Vellore", cc: "IN", lat: 12.9165, lon: 79.1325 }, "Ooty");
  assert.deepEqual(snapPlace("LK", 13.1147, 80.1098, by), { city: "", cc: "LK", lat: 13.1, lon: 80.1 }, "never across a border: a country with no big city keeps only the country");
});

test("GeoNames' cities file gives the cities of 100,000 people or more", () => {
  const row = (name: string, cc: string, lat: string, lon: string, pop: string) => ["1", name, name, "", lat, lon, "P", "PPLA", cc, "", "25", "", "", "", pop, "", "6", "Asia/Kolkata", "2026-01-01"].join("\t");
  const tsv = [row("Chennai", "IN", "13.08784", "80.27847", "4646732"), row("Avadi", "IN", "13.1147", "80.1098", "99999"), row("Bad", "in", "1", "2", "500000"), "short\tline", ""].join("\n");
  assert.deepEqual(parseCities(tsv), [["Chennai", "IN", 13.0878, 80.2785, 4646732]]);
});

test("the lookup gives a snapped city, and nothing for an address it cannot place", () => {
  const file = writeDb({ recordSize: 24, ipVersion: 6, networks: [["81.2.69.0/24", 0], ["81.2.70.0/23", 1]], records: [AVADI, NO_CITY] });
  const dir = join(file, "..");
  assert.match(Geo.open(dir).problem ?? "", /no city data/);
  writeFileSync(join(dir, GEO_CITIES), JSON.stringify([CHENNAI, ["bad"], VELLORE]));
  const { geo, problem } = Geo.open(dir);
  assert.equal(problem, null);
  assert.deepEqual(geo!.lookup("81.2.69.7"), { city: "Chennai", cc: "IN", lat: 13.0878, lon: 80.2785 });
  assert.equal(geo!.lookup("81.2.70.7"), undefined, "a record with no city");
  assert.equal(geo!.lookup("8.8.8.8"), undefined);
  assert.equal(geo!.lookup("not an address"), undefined);
  geo!.close();

  const other = writeDb({ recordSize: 24, ipVersion: 6, networks: [["81.2.69.0/24", 0]], records: [AVADI], type: "DBIP-Country-Lite" });
  writeFileSync(join(other, "..", GEO_CITIES), "[]");
  assert.match(Geo.open(join(other, "..")).problem ?? "", /not a city database/);
});
