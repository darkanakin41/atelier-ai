import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

import { fetchNpmScripts, fetchRunConfig, fetchMakeTargets } from "./npmScripts";

beforeEach(() => {
  mockInvoke.mockClear();
});

describe("fetchNpmScripts", () => {
  it("reads local npm scripts for a workspace with no remoteHost", async () => {
    mockInvoke.mockResolvedValue({ package_manager: "npm", scripts: [] });
    await fetchNpmScripts("/home/user/project", undefined);
    expect(mockInvoke).toHaveBeenCalledWith("read_npm_scripts", { folder: "/home/user/project" });
  });

  it("reads remote npm scripts, passing the host, when remoteHost is set", async () => {
    mockInvoke.mockResolvedValue({ package_manager: "npm", scripts: [] });
    await fetchNpmScripts("/home/user/project", "myhost");
    expect(mockInvoke).toHaveBeenCalledWith("read_remote_npm_scripts", { folder: "/home/user/project", host: "myhost" });
  });

  it("resolves with the data returned by invoke", async () => {
    const data = { package_manager: "pnpm", scripts: [{ name: "build", command: "vite build" }] };
    mockInvoke.mockResolvedValue(data);
    await expect(fetchNpmScripts("/f", undefined)).resolves.toEqual(data);
  });
});

describe("fetchRunConfig", () => {
  it("reads the OS run-config with no arguments", async () => {
    mockInvoke.mockResolvedValue({ run_command: "bash", run_args_prefix: ["-c"] });
    await fetchRunConfig();
    expect(mockInvoke).toHaveBeenCalledWith("read_run_config");
  });

  it("resolves with the data returned by invoke", async () => {
    const data = { run_command: "bash", run_args_prefix: ["-c"] };
    mockInvoke.mockResolvedValue(data);
    await expect(fetchRunConfig()).resolves.toEqual(data);
  });
});

describe("fetchMakeTargets", () => {
  it("reads local make targets for a workspace with no remoteHost", async () => {
    mockInvoke.mockResolvedValue(["build", "test"]);
    await fetchMakeTargets("/home/user/project", undefined);
    expect(mockInvoke).toHaveBeenCalledWith("read_make_targets", { folder: "/home/user/project" });
  });

  it("reads remote make targets, passing the host, when remoteHost is set", async () => {
    mockInvoke.mockResolvedValue(["build", "test"]);
    await fetchMakeTargets("/home/user/project", "myhost");
    expect(mockInvoke).toHaveBeenCalledWith("read_remote_make_targets", { folder: "/home/user/project", host: "myhost" });
  });

  it("resolves with the data returned by invoke", async () => {
    const data = ["build", "test", "lint"];
    mockInvoke.mockResolvedValue(data);
    await expect(fetchMakeTargets("/f", undefined)).resolves.toEqual(data);
  });
});
