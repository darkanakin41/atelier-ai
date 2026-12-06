import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { changelogRecentPlugin } from "./vite-plugin-changelog";

export default defineConfig({
  plugins: [react(), changelogRecentPlugin()],
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    globals: true,
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    testTimeout: 15000,
    maxWorkers: 1,
    // Node 25+ ships its own global localStorage, unusable without
    // --localstorage-file, and it shadows jsdom's working one.
    execArgv: ["--no-experimental-webstorage"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.stories.{ts,tsx}", "src/**/*.test.{ts,tsx}", "src/test/**"],
      reporter: ["text", "cobertura", "html"],
      reportsDirectory: "coverage",
    },
  },
});
