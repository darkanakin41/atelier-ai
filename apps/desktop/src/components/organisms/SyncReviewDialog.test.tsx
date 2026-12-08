import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SyncReviewDialog } from "./SyncReviewDialog";
import { reviewNote, type SyncStep } from "@/lib/profileDrift";
import { emptyConnector } from "@/lib/connectors";

const UPDATE: SyncStep = {
  id: "agent:claude",
  kind: "agent",
  agentId: "claude",
  action: "install",
  rule: { kind: "pinned", version: "2.1.40" },
  title: "Update Claude Code 2.1.31 → 2.1.40",
  command: "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40",
};
const AUTO_OFF: SyncStep = {
  id: "auto-updater",
  kind: "auto-updater",
  disable: true,
  configDirs: [""],
  title: "Turn off Claude Code auto-update",
  command: "Set env.DISABLE_AUTOUPDATER=1 in settings.json of 1 account",
};

function setup(props: Partial<Parameters<typeof SyncReviewDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <SyncReviewDialog
      open
      onOpenChange={onOpenChange}
      machineName="forge"
      host="forge"
      profileName="Workstation"
      steps={[UPDATE, AUTO_OFF]}
      notes={[]}
      liveSessions={1}
      onConfirm={onConfirm}
      {...props}
    />,
  );
  return { onConfirm, onOpenChange, user: userEvent.setup() };
}

describe("SyncReviewDialog", () => {
  it("lists each exact command and warns that running sessions keep their version", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "Sync forge to Workstation" })).toHaveTextContent(
      "Atelier runs these commands on forge over SSH, one at a time. Nothing is removed.",
    );
    expect(screen.getByText(UPDATE.command)).toBeInTheDocument();
    expect(screen.getByText(/1 session is running on forge/)).toBeInTheDocument();
  });

  it("runs the ticked steps on Enter", async () => {
    const { onConfirm, user } = setup();
    await user.click(screen.getByRole("checkbox", { name: AUTO_OFF.title }));
    expect(screen.getByRole("button", { name: "Sync 1 item" })).toBeEnabled();
    await user.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledWith([UPDATE]);
  });

  it("can't run with nothing ticked, and cancels", async () => {
    const { onConfirm, onOpenChange, user } = setup({ steps: [UPDATE] });
    await user.click(screen.getByRole("checkbox", { name: UPDATE.title }));
    expect(screen.getByRole("button", { name: "Sync 0 items" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows a manual install as an item it can't tick, and names this machine locally", () => {
    setup({
      host: undefined,
      machineName: "This machine",
      steps: [],
      liveSessions: 0,
      notes: [reviewNote({ kind: "missing", agentId: "opencode", rule: { kind: "latest" }, manual: true }, "This machine")!],
    });
    expect(screen.getByText(/runs these commands on this machine/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "OpenCode needs a manual install" })).toBeDisabled();
    expect(screen.queryByText(/session/)).not.toBeInTheDocument();
  });

  it("shows a connector with its secret source, and an OAuth sign-in it can't tick", () => {
    const github: SyncStep = {
      id: "connector:github",
      kind: "connector",
      connector: { ...emptyConnector(), name: "github", command: "npx", envVars: ["GITHUB_TOKEN"], auth: "secret" },
      accounts: [{ configDir: "", replace: true }],
      claudeVersion: "2.1.400",
      title: "Update connector github",
      command: "claude mcp remove github --scope user, then claude mcp add-json github - --scope user",
    };
    setup({
      steps: [github],
      liveSessions: 0,
      notes: [reviewNote({ kind: "connector-sign-in", name: "sentry", transport: "http", configDirs: [""] }, "forge")!],
    });
    expect(screen.getByText(`${github.command} · GITHUB_TOKEN from the keychain, on stdin`)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("A connector that differs is removed, then added again");
    expect(screen.getByRole("checkbox", { name: "Update connector github" })).toBeChecked();
    const signIn = screen.getByRole("checkbox", { name: "sentry needs sign-in" });
    expect(signIn).toBeDisabled();
    expect(signIn).not.toBeChecked();
    expect(screen.getByText(/open Claude Code on forge and run \/mcp/)).toBeInTheDocument();
  });
});
