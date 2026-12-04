import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { startApp } from "./app.ts";
import { Geo } from "./geo.ts";
import { Limits } from "./limits.ts";
import { Runner } from "./runner.ts";
import { Visits } from "./visits.ts";

/** Entry point: `npm run server`. Binds to 127.0.0.1 only; the reverse proxy is the public side. */
// The server holds only the fleet, faucet and keeper keys (ADR-0005), never the deployer key. A local run
// (NAMETAG_LOCAL=1) derives keys from the deployer key in .env, so it may not be mixed with server keys.
const serverKeys = Object.keys(process.env).some((k) => k.startsWith("NAMETAG_KEY_"));
if (process.env.DEPLOYER_PRIVATE_KEY && process.env.NAMETAG_LOCAL !== "1") {
  console.error("refusing to start: DEPLOYER_PRIVATE_KEY is set. The server must not hold the deployer key.");
  process.exit(1);
}
if (process.env.NAMETAG_LOCAL === "1" && serverKeys) {
  console.error("refusing to start: NAMETAG_LOCAL is for a local run and must not be set beside NAMETAG_KEY_* server keys.");
  process.exit(1);
}
const port = Number(process.env.PORT ?? 3310);
if (!Number.isInteger(port) || port <= 0) throw new Error("PORT must be a port number");
const limits = new Limits(fileURLToPath(new URL("../.state/limits.json", import.meta.url)));
const runner = new Runner(limits);
runner.startRegrowth();
// The founder's private visit count (ADR-0011): its page's path and PIN live only in the server's env file.
// Its city lookup reads DB-IP City Lite and GeoNames from server/.state/geo, put there by scripts/geo-update.sh.
const city = Geo.open(fileURLToPath(new URL("../.state/geo", import.meta.url)));
const visits = new Visits({ dir: fileURLToPath(new URL("../.state", import.meta.url)), pin: process.env.NAMETAG_VISITS_PIN, path: process.env.NAMETAG_VISITS_PATH, geo: city.geo });
const visitsPage = readFileSync(new URL("./visits-page.html", import.meta.url), "utf8");
startApp({ host: "127.0.0.1", port, routes: [visits.routes(() => visitsPage), runner.routes()] });
console.log(`nametag server on http://127.0.0.1:${port}`);
console.log(visits.enabled ? "visit count on" : `visit count off: ${visits.problem}`);
if (visits.enabled) console.log(city.geo ? "city lookup on" : `city lookup off: ${city.problem}`);
