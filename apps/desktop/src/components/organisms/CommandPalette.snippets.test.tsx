import { useState, type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue({ branch: "main" }) }));
const paste = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sendToSession", () => ({ pasteIntoSession: paste }));

import { useProjects } from "@/store/projects";
import { useSnippets } from "@/store/snippets";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { CommandPalette } from "./CommandPalette";

const noop = () => {};
const PROPS = {
  onSelectWorkspace: noop, onOpenDashboard: noop, onOpenAttentionQueue: noop, onOpenMachines: noop, onOpenCompare: noop, onFinishWorktree: noop,
  onOpenUsage: noop, onOpenSettings: noop, onShowShortcuts: noop, onNewWorkspace: noop, onNewTerminalSession: noop,
  onNewAgentSession: noop, onSplitHorizontal: noop, onSplitVertical: noop, onSplitHorizontalTerminal: noop,
  onSplitVerticalTerminal: noop, onCloseFocusedPane: noop, onReorganizeLayout: noop, onGoToNextBlocked: noop,
  sessionActionsEnabled: false, hasFocusedSession: true, canReorganizeLayout: false, blockedSessionCount: 0, showPreview: true,
};
const WORKSPACE: Workspace = {
  id: "w1", type: "workbench", name: "shop", folder: "/shop", agentId: "claude", projectId: "p1", createdAt: 0, sessionCount: 1,
};
const setPane = (session: Partial<Session>) =>
  useWorkspaces.setState({
    layouts: { w1: { root: makeLeaf({ sessionId: "a1", kind: "agent", status: "idle", name: "Fix rounding", ...session }), activeSessionId: "a1" } },
  });

function Shell(props: Partial<ComponentProps<typeof CommandPalette>>) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <div tabIndex={-1} data-testid="pane" data-pane-focus-wrapper="a1" />
      <CommandPalette {...PROPS} activeWorkspace={WORKSPACE} focusedPaneId="a1" open={open} onClose={() => setOpen(false)} {...props} />
    </>
  );
}
const search = (value: string) => fireEvent.change(screen.getByRole("combobox"), { target: { value } });
const rows = () => screen.getAllByRole("option").map((row) => row.textContent);

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  paste.mockReset().mockResolvedValue(undefined);
  const project = { folders: [], defaultAgentId: "claude" as const, createdAt: 0 };
  useProjects.setState({ projects: [{ ...project, id: "p1", name: "storefront" }, { ...project, id: "p2", name: "other" }] });
  useWorkspaces.setState({ workspaces: [WORKSPACE], activeId: "w1" });
  setPane({});
  const snippet = { text: "x", createdAt: 0 };
  useSnippets.setState({
    loaded: true,
    answers: new Map(),
    snippets: [
      { ...snippet, id: "s1", name: "Revert and explain" },
      { ...snippet, id: "s2", name: "Review before a pull request", lastUsedAt: 5 },
      { ...snippet, id: "s3", name: "Review for a ticket", text: "On {{branch}}:\ncheck {{ticket}}", projectId: "p1" },
      { ...snippet, id: "s4", name: "Review elsewhere", projectId: "p2" },
    ],
  });
});

it("lists the project's snippets, then those for all projects, then the actions", () => {
  render(<Shell />);
  search(";rev");
  expect(rows()).toEqual([
    "Review for a ticket2 variables", "Review before a pull request", "Revert and explain", "New snippet…", "Manage snippets",
  ]);
  search(";for");
  expect(screen.getByRole("combobox")).toHaveAccessibleDescription("to Fix rounding");
  const preview = screen.getByRole("complementary", { name: "Selection details" });
  expect(preview).toHaveTextContent("On branch: check ticket");
  expect(preview).toHaveTextContent("Filled in by Atelier: branch");
  expect(preview).toHaveTextContent("Asked before inserting: ticket");
});

it("also finds snippets in the normal search, after the actions", () => {
  render(<Shell />);
  search("snippet");
  expect(rows()).toContain("New snippet…");
  useSnippets.setState({ snippets: [{ id: "s1", name: "Settings help", text: "x", createdAt: 0 }] });
  search("settings");
  expect(rows().slice(-1)).toEqual(["Settings help"]);
});

it("has the focus in the dialog, and the palette gone, within the key press that chose the snippet", async () => {
  render(<Shell />);
  search(";ticket");
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
  expect(screen.getByLabelText("ticket")).toHaveFocus();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("ticket"), { target: { value: "A-1" } });
  expect(screen.getByRole("button", { name: "Insert" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Reading the branch…");
  await waitFor(() => expect(screen.getByRole("button", { name: "Insert" })).toBeEnabled());
  expect(screen.getByLabelText("ticket")).toHaveValue("A-1");
  expect(screen.getByLabelText("ticket")).toHaveFocus();
});

it("gives the focus back to where it was when the panes are not in view", async () => {
  const user = userEvent.setup();
  function Home() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Search</button>
        <CommandPalette {...PROPS} activeWorkspace={WORKSPACE} open={open} onClose={() => setOpen(false)} />
      </>
    );
  }
  render(<Home />);
  const opener = screen.getByRole("button", { name: "Search" });
  await user.click(opener);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(opener).toHaveFocus());

  await user.click(opener);
  search(";explain");
  await user.type(screen.getByRole("combobox"), "{Enter}");
  expect(await screen.findByRole("button", { name: "Copy text" })).toHaveFocus();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(opener).toHaveFocus());

  await user.click(opener);
  search(";");
  await user.click(screen.getByText("New snippet…"));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(opener).toHaveFocus());
});

it("fills in a snippet with a live preview, and gives the focus back to the pane", async () => {
  const user = userEvent.setup();
  render(<Shell />);
  search(";ticket");
  await user.type(screen.getByRole("combobox"), "{Enter}");

  const dialog = await screen.findByRole("dialog", { name: "Review for a ticket" });
  const field = within(dialog).getByLabelText("ticket");
  await waitFor(() => expect(field).toHaveFocus());
  const insert = within(dialog).getByRole("button", { name: "Insert" });
  expect(insert).toBeDisabled();
  await user.keyboard("{{{{branch}}");
  const text = "On main: check {{branch}}";
  expect(within(dialog).getByRole("group", { name: "Text to insert" })).toHaveTextContent(text);
  await user.keyboard("{Enter}");

  await waitFor(() => expect(screen.getByTestId("pane")).toHaveFocus());
  expect(paste).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "a1" }), text);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps what was typed when the agent refuses", async () => {
  paste.mockRejectedValue(new Error("This agent needs you."));
  const user = userEvent.setup();
  render(<Shell />);
  search(";ticket");
  await user.type(screen.getByRole("combobox"), "{Enter}");
  await user.type(await screen.findByLabelText("ticket"), "A-1{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent("This agent needs you.");
  expect(screen.getByLabelText("ticket")).toHaveValue("A-1");
  expect(screen.getByRole("button", { name: "Insert" })).toBeEnabled();
});

it("offers a copy when the active pane is not an agent", async () => {
  setPane({ kind: "terminal" });
  const user = userEvent.setup();
  render(<Shell />);
  search(";explain");
  expect(screen.getByRole("combobox")).toHaveAccessibleDescription("Open an agent first.");
  await user.type(screen.getByRole("combobox"), "{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent("Open an agent first.");
  await waitFor(() => expect(screen.getByRole("button", { name: "Copy text" })).toHaveFocus());
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByTestId("pane")).toHaveFocus());
  expect(paste).not.toHaveBeenCalled();
});

it("opens the editor, and the Snippets tab", async () => {
  const user = userEvent.setup();
  const onOpenSettings = vi.fn();
  const { unmount } = render(<Shell onOpenSettings={onOpenSettings} />);
  search(";");
  await user.click(screen.getByText("Manage snippets"));
  expect(onOpenSettings).toHaveBeenCalledWith("snippets");
  unmount();

  render(<Shell />);
  search(";");
  await user.click(screen.getByText("New snippet…"));
  expect(await screen.findByRole("dialog", { name: "New snippet" })).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByTestId("pane")).toHaveFocus());
});
