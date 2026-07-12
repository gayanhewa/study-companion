import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: "src/web",
  plugins: [react(), tailwindcss()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8787" },
  },
  // Vitest shares this config file; pin its root back to the repo root so
  // `tests/**` (Tasks 1-9 suite) is still discovered — the Vite `root` above
  // only applies to the dev server / build, not to test collection.
  test: {
    root: __dirname,
  },
});
