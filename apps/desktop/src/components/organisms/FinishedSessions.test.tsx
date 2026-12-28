import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { FinishedSessions } from "./FinishedSessions";
import type { FinishedSession, FolderChanges } from "@/lib/finishedSessions";
import { checkKey } from "@/lib/projectCheck";
import { useProjectChecks } from "@/store/projectChecks";
import { useProjects } from "@/store/projects";
import { useWorkspaces } from "@/store/workspaces";
import { makeCheckResult } from "@/test/checkFixtures";
import { makeFinishedSession } from "@/test/finishedSessionFixtures";

const row = (name: string, extra: Partial<FinishedSession> = {}) =>
  makeFinishedSession({ scrollbackId: name, sessionName: name, folders: [`/${name}`], ...extra });
const ready = (files: number, added = 0, removed = 0): FolderChanges => ({
  status: "ready",
  summary: { files, added, removed, entries: [] },
});

function show(props: Partial<ComponentProps<typeof FinishedSessions>> = {}) {
  const handlers = { onReview: vi.fn(), onOpen: vi.fn(), onRetry: vi.fn(), onDismiss: vi.fn(), onSetUpCheck: vi.fn(), onEmptied: vi.fn() };
  render(<FinishedSessions sessions={[row("a")]} byFolder={{}} {...handlers} {...props} />);
  return handlers;
}

function Dismissable({ names, onEmptied }: { names: string[]; onEmptied: () => void }) {
  const [sessions, setSessions] = useState(names.map((name) => row(name)));
  return (
    <FinishedSessions
      sessions={sessions}
      byFolder={{}}
      onReview={vi.fn()}
      onOpen={vi.fn()}
      onRetry={vi.fn()}
      onSetUpCheck={vi.fn()}
      onDismiss={(gone) => setSessions((all) => all.filter((s) => !gone.includes(s)))}
      onEmptied={onEmptied}
    />
  );
}

describe("FinishedSessions", () => {
  it("offers Review while the changes are read", async () => {
    const { onReview } = show();
    expect(screen.getByText("Reading changes…")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Review a" }));
    expect(onReview).toHaveBeenCalledWith(expect.objectContaining({ sessionName: "a" }), undefined);
  });

  it("shows the size of the changes and who shares them", () => {
    show({ sessions: [row("a", { sharedWith: ["b", "c"] })], byFolder: { [checkKey({ folder: "/a" })]: ready(3, 212, 180) } });
    expect(screen.getByText("+212")).toBeInTheDocument();
    expect(screen.getByText(/in 3 files, shared with b and 1 more/)).toBeInTheDocument();
  });

  it("counts the files when no line changed", () => {
    show({ byFolder: { [checkKey({ folder: "/a" })]: ready(1) } });
    expect(screen.getByText("1 file changed")).toBeInTheDocument();
  });

  it("offers Open when nothing is left to commit", async () => {
    const { onOpen } = show({ byFolder: { [checkKey({ folder: "/a" })]: ready(0) } });
    expect(screen.getByText("No uncommitted changes")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review a" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open a" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("says that a read failed, and tries again", async () => {
    const { onRetry } = show({ byFolder: { [checkKey({ folder: "/a" })]: { status: "failed" } } });
    expect(screen.getByText("Could not read the changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again a" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the machine and the time in the compact layout", () => {
    show({ compact: true });
    expect(screen.getByText("This machine · 18m ago")).toBeInTheDocument();
  });

  it("moves the focus to the next row, then the previous one, then out of the empty list", async () => {
    const onEmptied = vi.fn();
    render(<Dismissable names={["a", "b", "c"]} onEmptied={onEmptied} />);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss b" }));
    expect(screen.getByRole("button", { name: "Dismiss c" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Dismiss a" })).toHaveFocus();
    expect(onEmptied).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(onEmptied).toHaveBeenCalledTimes(1);
  });

  it("dismisses all, and hands the focus over", async () => {
    const onEmptied = vi.fn();
    render(<Dismissable names={["a", "b"]} onEmptied={onEmptied} />);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss all" }));
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(onEmptied).toHaveBeenCalledTimes(1);
  });

  it("opens the review of the folder that was checked, whichever root the panel shows", async () => {
    useProjects.setState({
      projects: [{ id: "p1", name: "store", folders: [], defaultAgentId: "claude", createdAt: 0, check: { command: "pnpm check", automatic: false, timeoutMinutes: 10 } }],
    });
    useWorkspaces.setState({
      workspaces: [{ id: "ws1", name: "ws", type: "workbench", folder: "/first", folders: ["/second"], projectId: "p1", agentId: "claude", createdAt: 0, sessionCount: 1 }],
    });
    useProjectChecks.setState({ results: { [checkKey({ folder: "/first" })]: makeCheckResult({ result: "failed" }) } });
    const { onReview } = show({ sessions: [row("a", { folders: ["/second", "/first"] })] });
    await userEvent.click(screen.getByRole("button", { name: "See output a" }));
    expect(onReview).toHaveBeenCalledWith(expect.objectContaining({ sessionName: "a" }), "/first");
  });
});
