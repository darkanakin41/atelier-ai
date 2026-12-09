import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { connectorFromInstalled, type InstalledConnector } from "@/lib/connectors";
import { updateStep, type DriftItem, type SyncStep } from "@/lib/profileDrift";
import type { MachineProfile } from "@/lib/machineProfiles";
import type { SyncRun } from "@/store/machineSync";

const mocks = vi.hoisted(() => ({
  agents: {} as Record<string, unknown>,
  connectors: {} as Record<string, unknown>,
  drift: {} as Record<string, unknown>,
  profiles: {} as Record<string, unknown>,
  sync: {} as Record<string, unknown>,
  removeConnector: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/lib/useMachineQuery", () => ({ useMachineQuery: () => mocks.agents }));
vi.mock("@/lib/useMachineConnectors", () => ({ useMachineConnectors: () => mocks.connectors }));
vi.mock("@/lib/useMachineDrift", () => ({ useMachineDrift: () => mocks.drift }));
vi.mock("@/store/claudeAccounts", () => ({ useAccountDirs: () => ["/home/dev/.claude"] }));
vi.mock("@/store/machineProfiles", () => ({
  useMachineProfiles: (sel: (s: typeof mocks.profiles) => unknown) => sel(mocks.profiles),
}));
vi.mock("@/store/machineSync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/store/machineSync")>()),
  useMachineSync: (sel: (s: typeof mocks.sync) => unknown) => sel(mocks.sync),
}));
vi.mock("@/lib/connectorIpc", () => ({ removeConnector: mocks.removeConnector }));
vi.mock("@/lib/agentSyncIpc", () => ({}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

import { MachineDetail } from "./MachineDetail";

const PROFILE: MachineProfile = {
  id: "p1",
  name: "Workstation",
  description: "",
  agents: [{ agentId: "claude", rule: { kind: "latest" } }],
  connectors: [],
};

const ENTRY = {
  key: "nas",
  host: "nas",
  name: "nas",
  address: "dev@nas",
  workspaces: [],
  running: 0,
  blocked: 0,
  liveSessions: 0,
};

const REPORT = {
  os: "Ubuntu 24.04 LTS",
  arch: "x86_64",
  agents: [{ binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.40" }],
};

const UPDATE_CLAUDE = updateStep("claude", { kind: "latest" }, "posix") as SyncStep;

function installed(name: string, args: string[] = [], hasCredential = false): InstalledConnector {
  return { name, transport: "stdio", command: "npx", args, url: null, envKeys: [], headerKeys: [], signedIn: null, hasCredential };
}

function connectorExtra(found: InstalledConnector, inCatalog: boolean): DriftItem {
  return { kind: "connector-extra", installed: found, configDirs: ["/home/dev/.claude"], inCatalog };
}

const store = {
  saveProfile: vi.fn(),
  saveConnector: vi.fn(),
  assign: vi.fn(),
  start: vi.fn(),
  retryFailed: vi.fn(),
  cancelRemaining: vi.fn(),
  dismiss: vi.fn(),
  reloadAgents: vi.fn(),
  reloadConnectors: vi.fn(),
};

function setState({ items = [] as DriftItem[], steps = [] as SyncStep[], run = undefined as SyncRun | undefined } = {}) {
  mocks.agents = { status: "ready", data: REPORT, reload: store.reloadAgents };
  mocks.connectors = { status: "ready", data: [], reload: store.reloadConnectors };
  mocks.drift = { profile: PROFILE, platform: "posix", items, steps, hostKey: "nas" };
  mocks.profiles = {
    profiles: [PROFILE],
    connectors: [],
    assign: store.assign,
    saveProfile: store.saveProfile,
    saveConnector: store.saveConnector,
  };
  mocks.sync = {
    runs: run ? { nas: run } : {},
    start: store.start,
    retryFailed: store.retryFailed,
    cancelRemaining: store.cancelRemaining,
    dismiss: store.dismiss,
  };
}

function detail() {
  return (
    <MachineDetail
      entry={ENTRY}
      connection={{ state: "online", lastSeenAt: 1 }}
      layouts={{}}
      retrying={false}
      onRetry={vi.fn()}
      onRemove={vi.fn()}
      onOpenWorkspace={vi.fn()}
      onNewWorkspace={vi.fn()}
    />
  );
}

function setup(state: Parameters<typeof setState>[0] = {}) {
  setState(state);
  const view = render(detail());
  return { ...view, user: userEvent.setup(), rerenderDetail: () => view.rerender(detail()) };
}

function runOf(status: "running" | "queued" | "failed" | "done", finishedAt?: number): SyncRun {
  return { profileName: "Workstation", startedAt: 0, finishedAt, steps: [{ step: UPDATE_CLAUDE, status }] };
}

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  vi.resetAllMocks();
  store.saveProfile.mockResolvedValue(undefined);
  store.saveConnector.mockResolvedValue(undefined);
});

describe("MachineDetail", () => {
  describe("add to profile", () => {
    it("adds an extra agent to the profile at latest", async () => {
      const { user } = setup({ items: [{ kind: "extra", agentId: "codex", version: "0.9.0" }] });
      await user.click(screen.getByRole("button", { name: "Add to profile" }));
      expect(store.saveProfile).toHaveBeenCalledWith({
        ...PROFILE,
        agents: [...PROFILE.agents, { agentId: "codex", rule: { kind: "latest" } }],
      });
      expect(store.saveConnector).not.toHaveBeenCalled();
    });

    it("adds a connector the catalog already holds without saving it again", async () => {
      const { user } = setup({ items: [connectorExtra(installed("github"), true)] });
      await user.click(screen.getByRole("button", { name: "Add to profile" }));
      expect(store.saveConnector).not.toHaveBeenCalled();
      expect(store.saveProfile).toHaveBeenCalledWith({ ...PROFILE, connectors: [{ name: "github" }] });
    });

    it("refuses a hand-installed connector with a masked credential", async () => {
      const { user } = setup({ items: [connectorExtra(installed("github", ["--token", "••••"], true), false)] });
      await user.click(screen.getByRole("button", { name: "Add to profile" }));
      expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("github has a credential in its command, arguments or URL"));
      expect(store.saveConnector).not.toHaveBeenCalled();
      expect(store.saveProfile).not.toHaveBeenCalled();
    });

    it("imports a hand-installed connector into the catalog, then lists it in the profile", async () => {
      const found = installed("playwright", ["@playwright/mcp@latest"]);
      const { user } = setup({ items: [connectorExtra(found, false)] });
      await user.click(screen.getByRole("button", { name: "Add to profile" }));
      expect(store.saveConnector).toHaveBeenCalledWith(connectorFromInstalled(found));
      expect(store.saveProfile).toHaveBeenCalledWith({ ...PROFILE, connectors: [{ name: "playwright" }] });
      expect(store.saveConnector.mock.invocationCallOrder[0]).toBeLessThan(
        store.saveProfile.mock.invocationCallOrder[0],
      );
    });

    it("toasts when the profile cannot be updated", async () => {
      store.saveProfile.mockRejectedValue(new Error("disk full"));
      const { user } = setup({ items: [connectorExtra(installed("github"), true)] });
      await user.click(screen.getByRole("button", { name: "Add to profile" }));
      await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't update the profile"));
    });
  });

  describe("remove from machine", () => {
    async function clickRemove() {
      const view = setup({ items: [connectorExtra(installed("github"), true)] });
      await view.user.click(screen.getByRole("tab", { name: /Connectors/ }));
      await view.user.click(screen.getByRole("button", { name: "Remove github from nas" }));
      return view;
    }

    it("does nothing when the confirmation is declined", async () => {
      const { user } = await clickRemove();
      await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
      expect(mocks.removeConnector).not.toHaveBeenCalled();
      expect(store.reloadConnectors).not.toHaveBeenCalled();
    });

    it("removes it from each account and reads the connectors again", async () => {
      mocks.removeConnector.mockResolvedValue({ exitCode: 0, output: "" });
      const { user } = await clickRemove();
      await user.click(screen.getByRole("button", { name: "Remove connector" }));
      expect(mocks.removeConnector).toHaveBeenCalledWith("nas", "github", ["/home/dev/.claude"]);
      expect(mocks.toast.success).toHaveBeenCalledWith("Removed github from nas");
      expect(store.reloadConnectors).toHaveBeenCalledTimes(1);
    });

    it("toasts the last output line when the removal exits non-zero", async () => {
      mocks.removeConnector.mockResolvedValue({ exitCode: 1, output: "Removing github\nNo MCP server named github" });
      const { user } = await clickRemove();
      await user.click(screen.getByRole("button", { name: "Remove connector" }));
      expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't remove github: No MCP server named github");
      expect(store.reloadConnectors).toHaveBeenCalledTimes(1);
    });

    it("toasts the error when the removal throws", async () => {
      mocks.removeConnector.mockRejectedValue(new Error("ssh: connection refused"));
      const { user } = await clickRemove();
      await user.click(screen.getByRole("button", { name: "Remove connector" }));
      expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't remove github: ssh: connection refused");
      expect(store.reloadConnectors).toHaveBeenCalledTimes(1);
    });
  });

  describe("sync button", () => {
    it("offers the drift steps, then starts the sync the review confirms", async () => {
      const { user } = setup({ steps: [UPDATE_CLAUDE] });
      await user.click(screen.getByRole("button", { name: "Sync 1 item" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sync 1 item" }));
      expect(store.start).toHaveBeenCalledWith("nas", "nas", "Workstation", [UPDATE_CLAUDE]);
    });

    it("shows nothing to sync without drift steps", () => {
      setup();
      expect(screen.queryByRole("button", { name: /^Sync \d/ })).not.toBeInTheDocument();
    });

    it("is disabled while a sync runs", () => {
      setup({ steps: [UPDATE_CLAUDE], run: runOf("running") });
      expect(screen.getByRole("button", { name: "Syncing…" })).toBeDisabled();
    });

    it("retries the failed items of a finished run", async () => {
      const { user } = setup({ steps: [UPDATE_CLAUDE], run: runOf("failed", 5) });
      await user.click(screen.getByRole("button", { name: "Retry 1 item" }));
      expect(store.retryFailed).toHaveBeenCalledWith("nas", "nas");
    });
  });

  it("reads agents and connectors again once a run finishes, and only once per finish", () => {
    const { rerenderDetail } = setup({ run: runOf("running") });
    expect(store.reloadAgents).not.toHaveBeenCalled();

    mocks.sync = { ...mocks.sync, runs: { nas: runOf("done", 5) } };
    rerenderDetail();
    rerenderDetail();
    expect(store.reloadAgents).toHaveBeenCalledTimes(1);
    expect(store.reloadConnectors).toHaveBeenCalledTimes(1);
  });

  it("does not reload for a run that had already finished when it opened", () => {
    setup({ run: runOf("done", 5) });
    expect(store.reloadAgents).not.toHaveBeenCalled();
  });

  it("opens the review on Update for an agent the profile can update", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("tab", { name: "Agents" }));
    await user.click(screen.getByRole("button", { name: "Update Claude Code" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sync 1 item" }));
    expect(store.start).toHaveBeenCalledWith("nas", "nas", "Workstation", [UPDATE_CLAUDE]);
  });

  it("cancels the remaining steps of a running sync", async () => {
    const run: SyncRun = {
      ...runOf("running"),
      steps: [...runOf("running").steps, { step: { ...UPDATE_CLAUDE, id: "queued" }, status: "queued" }],
    };
    const { user } = setup({ run });
    await user.click(screen.getByRole("button", { name: "Cancel remaining" }));
    expect(store.cancelRemaining).toHaveBeenCalledWith("nas");
  });

  it("disables Retry connection while the previous probe still runs", () => {
    setState();
    render(
      <MachineDetail
        entry={ENTRY}
        connection={{ state: "unreachable", reason: "SSH timed out" }}
        layouts={{}}
        retrying
        onRetry={vi.fn()}
        onRemove={vi.fn()}
        onOpenWorkspace={vi.fn()}
        onNewWorkspace={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Still checking…" })).toBeDisabled();
  });

  it("dismisses a finished run", async () => {
    const { user } = setup({ run: runOf("done", 5) });
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(store.dismiss).toHaveBeenCalledWith("nas");
  });
});
