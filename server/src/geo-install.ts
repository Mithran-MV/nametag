import { chmodSync, copyFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Geo, GEO_CITIES, GEO_DB, ipBytes, MmdbFile, parseCities } from "./geo.ts";

/**
 * Checks freshly downloaded city data and puts it where the server reads it. scripts/geo-update.sh runs this.
 * Usage: node --import tsx server/src/geo-install.ts <dbip-city-lite.mmdb> <cities15000.txt> <dir>
 *
 * The database must open as a city database and place two addresses of known country: Google's public DNS (IPv4) in the
 * US, and a Jio range (IPv6) in India. (DB-IP places Google's IPv6 DNS in Canada, so it is no test.) The cities file
 * must hold thousands of big cities, Chennai among them. Each file is written beside its target and then renamed over it,
 * so the server never opens half a file.
 */

const [dbFile, citiesFile, dir] = process.argv.slice(2);
if (!dbFile || !citiesFile || !dir) {
  console.error("usage: node --import tsx server/src/geo-install.ts <dbip-city-lite.mmdb> <cities15000.txt> <dir>");
  process.exit(2);
}

const db = new MmdbFile(dbFile);
const { databaseType, buildEpoch } = db.meta;
if (!databaseType.includes("City")) throw new Error(`not a city database: ${databaseType}`);
for (const [ip, cc] of [["8.8.8.8", "US"], ["2405:201::/64", "IN"]]) {
  const rec = db.lookup(ipBytes(ip)!) as { country?: { iso_code?: unknown } } | undefined;
  if (rec?.country?.iso_code !== cc) throw new Error(`${ip} is placed in ${String(rec?.country?.iso_code)}, not ${cc}: the file is not what it should be`);
}
db.close();

const cities = parseCities(readFileSync(citiesFile, "utf8"));
if (cities.length < 3000 || !cities.some((c) => c[0] === "Chennai" && c[1] === "IN"))
  throw new Error(`the cities file has ${cities.length} cities of 100,000 or more, or no Chennai: it looks cut short`);

const put = (target: string, write: (tmp: string) => void) => {
  const tmp = `${target}.new`;
  write(tmp);
  chmodSync(tmp, 0o600);
  renameSync(tmp, target);
};
put(join(dir, GEO_DB), (tmp) => copyFileSync(dbFile, tmp));
put(join(dir, GEO_CITIES), (tmp) => writeFileSync(tmp, JSON.stringify(cities)));

// A last check through the code the server runs.
const { geo, problem } = Geo.open(dir);
if (!geo) throw new Error(problem ?? "the city data did not open");
const built = new Date(buildEpoch * 1000).toISOString().slice(0, 10);
console.log(`city data installed in ${dir}: ${databaseType} built ${built}, ${cities.length} cities; 8.8.8.8 is ${JSON.stringify(geo.lookup("8.8.8.8"))}`);
geo.close();
