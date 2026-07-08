import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { readAtelierConfig, writeAtelierConfig } from "./atelierConfig";

beforeEach(() => {
  mockInvoke.mockReset();
});

describe("readAtelierConfig", () => {
  it("parses a valid config file", async () => {
    mockInvoke.mockResolvedValueOnce(JSON.stringify({ setup: "npm install", run: "npm run dev" }));
    const config = await readAtelierConfig("/repo");
    expect(mockInvoke).toHaveBeenCalledWith("local_read_file", { path: "/repo/.atelier/config.json" });
    expect(config).toEqual({ setup: "npm install", run: "npm run dev" });
  });

  it("returns an empty config when the file does not exist", async () => {
    mockInvoke.mockRejectedValueOnce("no such file");
    const config = await readAtelierConfig("/repo");
    expect(config).toEqual({});
  });

  it("returns an empty config when the file contains malformed JSON", async () => {
    mockInvoke.mockResolvedValueOnce("{ not json");
    const config = await readAtelierConfig("/repo");
    expect(config).toEqual({});
  });

  it("returns an empty config when the JSON is not an object", async () => {
    mockInvoke.mockResolvedValueOnce("42");
    const config = await readAtelierConfig("/repo");
    expect(config).toEqual({});
  });

  it("drops non-string setup/run fields", async () => {
    mockInvoke.mockResolvedValueOnce(JSON.stringify({ setup: 1, run: null }));
    const config = await readAtelierConfig("/repo");
    expect(config).toEqual({ setup: undefined, run: undefined });
  });

  it("tolerates a config with only run set", async () => {
    mockInvoke.mockResolvedValueOnce(JSON.stringify({ run: "make dev" }));
    const config = await readAtelierConfig("/repo");
    expect(config).toEqual({ setup: undefined, run: "make dev" });
  });
});

describe("writeAtelierConfig", () => {
  it("writes the config as JSON under .atelier/config.json via write_ticket_file", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);
    await writeAtelierConfig("/repo", { setup: "npm install", run: "npm run dev" });
    expect(mockInvoke).toHaveBeenCalledWith("write_ticket_file", {
      folder: "/repo",
      relPath: ".atelier/config.json",
      content: JSON.stringify({ setup: "npm install", run: "npm run dev" }, null, 2),
    });
  });
});
