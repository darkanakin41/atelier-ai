import { defineConfig } from "vitest/config";

// Integration tests hit a real Postgres (DATABASE_URL) and are never part of
// the default `pnpm test` / CI `unit:*` jobs — see docs/development.md and
// the `integration:backend` GitLab CI job. Run manually with `pnpm test:integration`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.integration.test.ts"],
    maxWorkers: 1,
  },
});
