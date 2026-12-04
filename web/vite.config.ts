import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run web:dev` proxies the API to a local server (`NAMETAG_LOCAL=1 PORT=3399 npm run server`), or to
// NAMETAG_API, such as the live page, to work on the front end alone.
const api = process.env.NAMETAG_API ?? "http://127.0.0.1:3399";
// The game's presence socket goes where the API does, unless NAMETAG_WS points it at a local server.
const ws = process.env.NAMETAG_WS ?? api.replace(/^http/, "ws");
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": { target: api, changeOrigin: true }, "/mcp": { target: api, changeOrigin: true }, "/ws": { target: ws, ws: true, changeOrigin: true } },
    fs: { allow: [".."] },
  },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
});
