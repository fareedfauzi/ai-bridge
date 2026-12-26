import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const DEV_SOURCES = " http://localhost:5173 ws://localhost:5173";

export default defineConfig({
  base: "./",
  server: { port: 5173, strictPort: true },
  plugins: [react(), {
    name: "production-content-policy",
    apply: "build",
    transformIndexHtml: html => html.replace(DEV_SOURCES, ""),
  }],
  test: { include: ["tests/*.test.{ts,tsx}"], environment: "jsdom" },
});
