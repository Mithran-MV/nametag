import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { isIPv4, isIPv6 } from "node:net";
import { join } from "node:path";

/**
 * Where a visitor is, to the nearest big city (ADR-0011). The address is looked up in a local copy of DB-IP's free
 * City Lite database at the moment a beacon arrives, and is never written. What the visit count keeps is a big city
 * (GeoNames, 100,000 people or more) in the same country, its country and its centre, so a suburb or a village reads as
 * its city: never a place smaller than that.
 *
 * The database is a MaxMind DB file of about 125 MB. It is read in place, a few bytes at a time, instead of into memory:
 * the server it runs on is short of memory and shares it with other sites. The format is MaxMind's published
 * "MaxMind DB File Format Specification" 2.0 (https://maxmind.github.io/MaxMind-DB/).
 */

/** A place as the visit count keeps it: never finer than a city, and the coordinates are the city's centre. */
export type Place = { city: string; cc: string; lat: number; lon: number };

/** One GeoNames city: name, country code, latitude, longitude, population. */
export type BigCity = [string, string, number, number, number];

const MARKER = Buffer.from("abcdef4d61784d696e642e636f6d", "hex"); // "\xAB\xCD\xEF" + "MaxMind.com"
const META_WINDOW = 128 * 1024;
const MAX_DEPTH = 16;
/** Values decoded per lookup, and the longest string or bytes value: a real record needs far less of both. */
const MAX_STEPS = 5_000;
const MAX_VALUE_BYTES = 64 * 1024;

export type MmdbMeta = { nodeCount: number; recordSize: number; ipVersion: number; databaseType: string; buildEpoch: number };

/** A MaxMind DB file read with positional reads. Lookups take a few dozen small reads, served from the page cache. */
export class MmdbFile {
  readonly meta: MmdbMeta;
  private readonly fd: number;
  private readonly size: number;
  private readonly treeSize: number;
  private readonly dataStart: number;
  private ipv4Start = -1;
  private block = { pos: -1, buf: Buffer.alloc(0) };
  private steps = 0;

  constructor(file: string) {
    this.fd = openSync(file, "r");
    try {
      this.size = fstatSync(this.fd).size;
      const from = Math.max(0, this.size - META_WINDOW);
      const tail = Buffer.alloc(this.size - from);
      readSync(this.fd, tail, 0, tail.length, from);
      const at = tail.lastIndexOf(MARKER);
      if (at < 0) throw new Error("not a MaxMind DB file (no metadata marker)");
      const metaStart = from + at + MARKER.length;
      this.steps = MAX_STEPS;
      const [m] = this.decode(metaStart, metaStart, 0);
      const meta = m as Record<string, unknown>;
      const nodeCount = Number(meta.node_count);
      const recordSize = Number(meta.record_size);
      const ipVersion = Number(meta.ip_version);
      if (Number(meta.binary_format_major_version) !== 2) throw new Error("unsupported MaxMind DB format version");
      if (![24, 28, 32].includes(recordSize)) throw new Error(`unsupported record size ${recordSize}`);
      if (ipVersion !== 4 && ipVersion !== 6) throw new Error(`unsupported IP version ${ipVersion}`);
      if (!Number.isSafeInteger(nodeCount) || nodeCount <= 0) throw new Error("bad node count");
      this.treeSize = (nodeCount * recordSize) / 4;
      this.dataStart = this.treeSize + 16;
      if (this.dataStart > metaStart) throw new Error("the search tree runs past the data");
      this.meta = { nodeCount, recordSize, ipVersion, databaseType: String(meta.database_type ?? ""), buildEpoch: Number(meta.build_epoch ?? 0) };
    } catch (e) {
      closeSync(this.fd);
      throw e;
    }
  }

  close() {
    closeSync(this.fd);
  }

  /** The record for an address (4 bytes for IPv4, 16 for IPv6), or undefined when the database has none. */
  lookup(addr: Uint8Array): unknown {
    const { nodeCount, ipVersion } = this.meta;
    let node = 0;
    if (addr.length === 4) {
      if (ipVersion === 6) node = this.v4Start();
    } else if (addr.length !== 16 || ipVersion === 4) {
      return undefined;
    }
    const bits = addr.length * 8;
    for (let i = 0; i < bits && node < nodeCount; i++) node = this.record(node, (addr[i >> 3] >> (7 - (i & 7))) & 1);
    if (node <= nodeCount) return undefined; // == nodeCount: no data; < nodeCount: the tree is deeper than the address
    const pos = this.treeSize + (node - nodeCount); // = data section start + (record - node count - 16)
    if (pos < this.dataStart || pos >= this.size) throw new Error("a record points outside the data section");
    this.steps = MAX_STEPS; // a broken or hostile file cannot make one lookup do unbounded work
    return this.decode(pos, this.dataStart, 0)[0];
  }

  /** IPv4 addresses sit under ::/96 in an IPv6 tree: the node after 96 zero bits. */
  private v4Start(): number {
    if (this.ipv4Start < 0) {
      let node = 0;
      for (let i = 0; i < 96 && node < this.meta.nodeCount; i++) node = this.record(node, 0);
      this.ipv4Start = node;
    }
    return this.ipv4Start;
  }

  private record(node: number, bit: number): number {
    const rs = this.meta.recordSize;
    const b = this.bytes((node * rs) / 4, rs / 4);
    if (rs === 24) return bit ? b.readUIntBE(3, 3) : b.readUIntBE(0, 3);
    if (rs === 28) return bit ? ((b[3] & 0x0f) * 2 ** 24 + b.readUIntBE(4, 3)) : ((b[3] >> 4) * 2 ** 24 + b.readUIntBE(0, 3));
    return bit ? b.readUInt32BE(4) : b.readUInt32BE(0);
  }

  /** `len` bytes at `pos`, read 4 KB at a time and kept until the next read lands elsewhere. */
  private bytes(pos: number, len: number): Buffer {
    if (pos < 0 || len < 0 || pos + len > this.size) throw new Error("a read runs outside the file");
    const b = this.block;
    if (pos >= b.pos && pos + len <= b.pos + b.buf.length) return b.buf.subarray(pos - b.pos, pos - b.pos + len);
    const n = Math.min(Math.max(len, 4096), this.size - pos);
    const buf = Buffer.allocUnsafe(n);
    if (readSync(this.fd, buf, 0, n, pos) !== n) throw new Error("a short read: the file changed under the reader");
    this.block = { pos, buf };
    return buf.subarray(0, len);
  }

  /** Decodes one value at `pos`. Pointers are relative to `base`. Returns the value and where the next value starts. */
  private decode(pos: number, base: number, depth: number): [unknown, number] {
    if (depth > MAX_DEPTH) throw new Error("data nested too deep");
    if (--this.steps < 0) throw new Error("a record too large to be real");
    const ctrl = this.bytes(pos++, 1)[0];
    let type = ctrl >> 5;
    if (type === 1) {
      const ss = (ctrl >> 3) & 3;
      const v = ctrl & 7;
      let p: number;
      if (ss === 0) p = v * 2 ** 8 + this.bytes(pos, 1)[0];
      else if (ss === 1) p = v * 2 ** 16 + this.bytes(pos, 2).readUInt16BE(0) + 2048;
      else if (ss === 2) p = v * 2 ** 24 + this.bytes(pos, 3).readUIntBE(0, 3) + 526336;
      else p = this.bytes(pos, 4).readUInt32BE(0);
      return [this.decode(base + p, base, depth + 1)[0], pos + ss + 1];
    }
    if (type === 0) type = 7 + this.bytes(pos++, 1)[0];
    let size = ctrl & 0x1f;
    if (size === 29) {
      size = 29 + this.bytes(pos, 1)[0];
      pos += 1;
    } else if (size === 30) {
      size = 285 + this.bytes(pos, 2).readUInt16BE(0);
      pos += 2;
    } else if (size === 31) {
      size = 65821 + this.bytes(pos, 3).readUIntBE(0, 3);
      pos += 3;
    }
    if ((type === 2 || type === 4) && size > MAX_VALUE_BYTES) throw new Error("a string too long to be real");
    switch (type) {
      case 2:
        return [this.bytes(pos, size).toString("utf8"), pos + size];
      case 3:
        if (size !== 8) throw new Error("a double that is not 8 bytes");
        return [this.bytes(pos, 8).readDoubleBE(0), pos + 8];
      case 4:
        return [Buffer.from(this.bytes(pos, size)), pos + size];
      case 5:
      case 6:
        if (size > 4) throw new Error("an unsigned integer too long for its type");
        return [size ? this.bytes(pos, size).readUIntBE(0, size) : 0, pos + size];
      case 8:
        if (size > 4) throw new Error("an int32 longer than 4 bytes");
        return [size === 4 ? this.bytes(pos, 4).readInt32BE(0) : size ? this.bytes(pos, size).readUIntBE(0, size) : 0, pos + size];
      case 9:
      case 10:
        if (size > (type === 9 ? 8 : 16)) throw new Error("an unsigned integer too long for its type");
        return [size ? BigInt(`0x${this.bytes(pos, size).toString("hex")}`) : 0n, pos + size];
      case 7: {
        const map: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
        for (let i = 0; i < size; i++) {
          const [k, afterKey] = this.decode(pos, base, depth + 1);
          if (typeof k !== "string") throw new Error("a map key that is not a string");
          const [v, afterValue] = this.decode(afterKey, base, depth + 1);
          map[k] = v;
          pos = afterValue;
        }
        return [map, pos];
      }
      case 11: {
        const list: unknown[] = [];
        for (let i = 0; i < size; i++) {
          const [v, next] = this.decode(pos, base, depth + 1);
          list.push(v);
          pos = next;
        }
        return [list, pos];
      }
      case 14:
        return [size !== 0, pos];
      case 15:
        if (size !== 4) throw new Error("a float that is not 4 bytes");
        return [this.bytes(pos, 4).readFloatBE(0), pos + 4];
      default:
        throw new Error(`unknown data type ${type}`);
    }
  }
}

/** The bytes of an address as the server keys it: IPv4 as is, IPv6 as its /64 ("2001:db8:1:2::/64"). Null for anything else. */
export function ipBytes(key: string): Uint8Array | null {
  const ip = key.replace(/\/\d{1,3}$/, "");
  if (isIPv4(ip)) return Uint8Array.from(ip.split(".").map(Number));
  if (!isIPv6(ip) || ip.includes(".")) return null;
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right] : left;
  if (groups.length !== 8) return null;
  const out = new Uint8Array(16);
  groups.forEach((g, i) => {
    const n = parseInt(g, 16);
    out[2 * i] = n >> 8;
    out[2 * i + 1] = n & 0xff;
  });
  return out;
}

/** Great-circle distance in km. */
export function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const METRO_KM = 50;

/**
 * Snaps a looked-up place to a big city in the same country: a city of a million or more within 50 km if there is one
 * (so Avadi, or Guduvanchery beside smaller Tambaram, read as Chennai), else the nearest city of 100,000 or more at any
 * distance (so Ooty reads as Coimbatore). A village never keeps its own name. In a country with no city that big, only
 * the country is kept: an empty city name, at coordinates rounded to one decimal.
 */
export function snapPlace(cc: string, lat: number, lon: number, byCountry: Map<string, BigCity[]>): Place {
  let metro: BigCity | undefined;
  let metroKm = METRO_KM;
  let nearest: BigCity | undefined;
  let nearestKm = Infinity;
  for (const c of byCountry.get(cc) ?? []) {
    const d = km(lat, lon, c[2], c[3]);
    if (c[4] >= 1_000_000 && d <= metroKm) {
      metroKm = d;
      metro = c;
    }
    if (d < nearestKm) {
      nearestKm = d;
      nearest = c;
    }
  }
  const best = metro ?? nearest;
  if (best) return { city: best[0], cc, lat: best[2], lon: best[3] };
  return { city: "", cc, lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 };
}

/** GeoNames' cities file (tab-separated, one city per line) to the cities of `minPop` or more. */
export function parseCities(tsv: string, minPop = 100_000): BigCity[] {
  const out: BigCity[] = [];
  for (const line of tsv.split("\n")) {
    const c = line.split("\t");
    if (c.length < 15) continue;
    const pop = Number(c[14]);
    const lat = Number(c[4]);
    const lon = Number(c[5]);
    if (!(pop >= minPop) || !Number.isFinite(lat) || !Number.isFinite(lon) || !/^[A-Z]{2}$/.test(c[8])) continue;
    out.push([c[1].slice(0, 64), c[8], Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4, pop]);
  }
  return out;
}

export const GEO_DB = "dbip-city-lite.mmdb";
export const GEO_CITIES = "bigcities.json";

const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** The city lookup the visit count uses. `open` returns null, with the reason, when the data is not on the server. */
export class Geo {
  private warned = false;

  private constructor(
    private readonly db: MmdbFile,
    private readonly byCountry: Map<string, BigCity[]>,
  ) {}

  static open(dir: string): { geo: Geo | null; problem: string | null } {
    const dbFile = join(dir, GEO_DB);
    const citiesFile = join(dir, GEO_CITIES);
    if (!existsSync(dbFile) || !existsSync(citiesFile)) return { geo: null, problem: `no city data in ${dir} (run scripts/geo-update.sh)` };
    try {
      const db = new MmdbFile(dbFile);
      if (!db.meta.databaseType.includes("City")) {
        db.close();
        return { geo: null, problem: `${dbFile} is not a city database` };
      }
      const byCountry = new Map<string, BigCity[]>();
      for (const c of JSON.parse(readFileSync(citiesFile, "utf8")) as BigCity[]) {
        if (!Array.isArray(c) || typeof c[0] !== "string" || typeof c[1] !== "string" || typeof c[2] !== "number" || typeof c[3] !== "number" || typeof c[4] !== "number") continue;
        const list = byCountry.get(c[1]) ?? [];
        list.push(c);
        byCountry.set(c[1], list);
      }
      return { geo: new Geo(db, byCountry), problem: null };
    } catch (e) {
      return { geo: null, problem: `the city data in ${dir} could not be read (${(e as Error).message})` };
    }
  }

  /** The visitor's city, from the server's key for their address. Undefined when unknown; never throws. */
  lookup(ipKey: string): Place | undefined {
    const addr = ipBytes(ipKey);
    if (!addr) return undefined;
    try {
      const rec = this.db.lookup(addr) as Record<string, Record<string, unknown> | undefined> | undefined;
      if (!rec || typeof rec !== "object") return undefined;
      const cc = str(rec.country?.iso_code).toUpperCase();
      const names = rec.city?.names as Record<string, unknown> | undefined;
      const loc = rec.location as Record<string, unknown> | undefined;
      const lat = loc?.latitude;
      const lon = loc?.longitude;
      // A record with no city places its address only by country, at the country's middle: that is not a place to snap.
      if (!/^[A-Z]{2}$/.test(cc) || !str(names?.en) || typeof lat !== "number" || typeof lon !== "number" || Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
      return snapPlace(cc, lat, lon, this.byCountry);
    } catch (e) {
      if (!this.warned) console.error(`city lookup: ${(e as Error).message}`);
      this.warned = true;
      return undefined;
    }
  }

  close() {
    this.db.close();
  }
}
