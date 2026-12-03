import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run web:dev` proxies the API to a local server (`NAMETAG_LOCAL=1 PORT=3399 npm run server`).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:3399", "/mcp": "http://127.0.0.1:3399" },
    fs: { allow: [".."] },
  },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
});
