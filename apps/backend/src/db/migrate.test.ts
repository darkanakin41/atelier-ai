import { describe, it, expect, vi, beforeEach } from "vitest";

const mockMigrate = vi.hoisted(() => vi.fn());
const mockDb = vi.hoisted(() => ({}));

vi.mock("drizzle-orm/node-postgres/migrator", () => ({ migrate: mockMigrate }));
vi.mock("./client.js", () => ({ db: mockDb }));

import { runMigrations } from "./migrate.js";

describe("runMigrations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("runs migrations against the db using the migrations folder", async () => {
    await runMigrations();

    expect(mockMigrate).toHaveBeenCalledTimes(1);
    const [dbArg, opts] = mockMigrate.mock.calls[0];
    expect(dbArg).toBe(mockDb);
    expect(opts.migrationsFolder).toMatch(/migrations$/);
  });

  it("propagates migration failures", async () => {
    mockMigrate.mockRejectedValueOnce(new Error("boom"));
    await expect(runMigrations()).rejects.toThrow("boom");
  });
});
