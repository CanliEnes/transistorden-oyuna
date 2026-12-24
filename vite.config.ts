import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: { target: "es2023", chunkSizeWarningLimit: 900 },
  test: { include: ["test/**/*.test.ts"] },
} as Parameters<typeof defineConfig>[0]);
