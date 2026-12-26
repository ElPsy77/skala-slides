import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

declare const process: { env: Record<string, string | undefined> };

// Сборка идёт вне OneDrive (см. scripts/dev/web.sh), готовые файлы кладутся обратно в web/dist.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: process.env.SKALA_WEB_OUT ?? "dist",
    emptyOutDir: true,
    target: "chrome111",
    chunkSizeWarningLimit: 900,
    license: { fileName: "licenses.md" }, // лицензии библиотек, которые попали в сборку
  },
  server: { proxy: { "/api": "http://127.0.0.1:8765", "/resources": "http://127.0.0.1:8765" } },
  test: { include: ["src/**/*.test.{ts,tsx}"] },
});
