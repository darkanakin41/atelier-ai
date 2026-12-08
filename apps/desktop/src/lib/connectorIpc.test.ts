import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  connectorSecretsStatus,
  deleteConnectorSecret,
  readMachineConnectors,
  removeConnector,
  setConnectorSecret,
  updateConnectorSecrets,
} from "./connectorIpc";

beforeEach(() => invoke.mockReset());

describe("connector IPC", () => {
  it("reads every account of a machine, this machine as no host", async () => {
    invoke.mockResolvedValue([]);
    await readMachineConnectors(undefined, ["", "/w"]);
    expect(invoke).toHaveBeenCalledWith("read_machine_connectors", { host: null, configDirs: ["", "/w"] });
  });

  it("removes a connector from the listed accounts", async () => {
    invoke.mockResolvedValue({ command: "claude mcp remove x --scope user", exitCode: 0, timedOut: false, output: "" });
    await removeConnector("forge", "x", [""]);
    expect(invoke).toHaveBeenCalledWith("remove_connector", { host: "forge", name: "x", configDirs: [""] });
  });

  it("stores, deletes and checks secrets by name", async () => {
    invoke.mockResolvedValue(undefined);
    await setConnectorSecret("github", "GITHUB_TOKEN", "ghp_x");
    expect(invoke).toHaveBeenCalledWith("set_connector_secret", { connector: "github", key: "GITHUB_TOKEN", value: "ghp_x" });
    await deleteConnectorSecret("github", "GITHUB_TOKEN");
    expect(invoke).toHaveBeenLastCalledWith("delete_connector_secret", { connector: "github", key: "GITHUB_TOKEN" });
    invoke.mockResolvedValue([true, false]);
    expect(await connectorSecretsStatus("github", ["A", "B"])).toEqual({ A: true, B: false });
    expect(invoke).toHaveBeenLastCalledWith("connector_secrets_status", { connector: "github", keys: ["A", "B"] });
  });

  it("asks nothing for a connector without secrets", async () => {
    expect(await connectorSecretsStatus("playwright", [])).toEqual({});
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("updateConnectorSecrets", () => {
  it("stores the typed values, then deletes the dropped names", async () => {
    invoke.mockResolvedValue(undefined);
    await updateConnectorSecrets("github", { A: "1", B: "2" }, ["OLD"]);
    expect(invoke.mock.calls.map(([cmd, args]) => [cmd, args.key])).toEqual([
      ["set_connector_secret", "A"],
      ["set_connector_secret", "B"],
      ["delete_connector_secret", "OLD"],
    ]);
  });
});
