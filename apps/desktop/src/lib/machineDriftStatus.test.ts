import { describe, it, expect } from "vitest";
import { combinedStatus, isConnectorItem, type QueryStatus } from "./machineDriftStatus";
import { emptyConnector, type InstalledConnector } from "@/lib/connectors";
import type { DriftItem } from "@/lib/profileDrift";

describe("isConnectorItem", () => {
  const connectorItems: DriftItem[] = [
    {
      kind: "connector",
      state: "missing",
      connector: emptyConnector(),
      accounts: [],
      fields: [],
      claudeVersion: null,
      blocked: null,
    },
    { kind: "connector-sign-in", name: "sentry", transport: "http", configDirs: [""] },
    { kind: "connector-extra", installed: {} as InstalledConnector, configDirs: [""], inCatalog: false },
  ];
  const agentItems: DriftItem[] = [
    { kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false },
    { kind: "version", agentId: "claude", rule: { kind: "latest" }, installed: "1.0.0", manual: false },
    { kind: "auto-updater", disable: true, configDirs: [""] },
    { kind: "extra", agentId: "claude", version: null },
  ];

  it.each(connectorItems.map((i) => [i.kind, i] as const))("counts %s as a connector item", (_, item) => {
    expect(isConnectorItem(item)).toBe(true);
  });

  it.each(agentItems.map((i) => [i.kind, i] as const))("does not count %s as a connector item", (_, item) => {
    expect(isConnectorItem(item)).toBe(false);
  });
});

describe("combinedStatus", () => {
  const cases: [QueryStatus, QueryStatus, QueryStatus][] = [
    ["error", "ready", "error"],
    ["ready", "error", "error"],
    ["error", "loading", "error"],
    ["loading", "error", "error"],
    ["loading", "ready", "loading"],
    ["ready", "loading", "loading"],
    ["loading", "loading", "loading"],
    ["ready", "ready", "ready"],
  ];

  it.each(cases)("combines %s and %s into %s", (a, b, expected) => {
    expect(combinedStatus(a, b)).toBe(expected);
  });
});
