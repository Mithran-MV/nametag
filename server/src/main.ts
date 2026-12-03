import { startApp } from "./app.ts";

/** Entry point: `npm run server`. Binds to 127.0.0.1 only; the reverse proxy is the public side. */
const port = Number(process.env.PORT ?? 3310);
if (!Number.isInteger(port) || port <= 0) throw new Error("PORT must be a port number");
startApp({ host: "127.0.0.1", port });
console.log(`nametag server on http://127.0.0.1:${port}`);
