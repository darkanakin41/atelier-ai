import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { folderPair, type SharedFile } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import { SharedFileWarnings } from "./SharedFileWarnings";

const check = vi.fn();
const onCompare = vi.fn();
const onLastDismissed = vi.fn();
const base = "a".repeat(40);
const pair = folderPair("/a", "/b");
const workspaces = [
  { id: "a", name: "Refactor billing", folder: "/a", projectId: "p1" },
  { id: "b", name: "Migrate search", folder: "/b", projectId: "p1" },
  { id: "b2", name: "Search tests", folder: "/b", projectId: "p1" },
  { id: "c", name: "Fix login", folder: "/c", projectId: "p1" },
] as Workspace[];
const layout = {
  root: { id: "l", type: "leaf", session: { sessionId: "s", kind: "agent", status: "working" } },
  activeSessionId: "s",
} as WorkspaceLayout;

const file = (path: string, overlaps: boolean): SharedFile => ({ leftPath: path, rightPath: path, overlaps });
const share = (...files: SharedFile[]) =>
  act(() => useSharedChanges.setState({ byPair: { [pair.key]: { base, leftBranch: null, rightBranch: null, files } } }));

function show(...ids: string[]) {
  cleanup();
  render(
    <SharedFileWarnings
      workspaces={workspaces}
      layouts={Object.fromEntries(ids.map((id) => [id, layout]))}
      projectNameById={new Map([["p1", "storefront"]])}
      onCompare={onCompare}
      onLastDismissed={onLastDismissed}
    />,
  );
}

beforeEach(() => {
  check.mockReset();
  onCompare.mockReset();
  onLastDismissed.mockReset();
  useSharedChanges.setState({ byPair: {}, ignored: {}, dismissed: {}, check });
  show("a", "b");
});

it("checks the pairs when it is shown", () => {
  expect(check).toHaveBeenCalledExactlyOnceWith([pair]);
});

it("says how many files both change, and compares the pair", async () => {
  share(file("a.ts", true), file("b.ts", false));
  expect(screen.getByRole("listitem")).toHaveTextContent(
    "Refactor billing and Migrate search both change 2 files in storefront. The same lines in 1 of them.",
  );
  await userEvent.click(screen.getByRole("button", { name: "Compare Refactor billing and Migrate search" }));
  expect(onCompare).toHaveBeenCalledWith("a", "b", base);
});

it("stays silent when no file has the same lines changed", () => {
  share(file("a.ts", false));
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});

it("leaves out ignored files", () => {
  share(file("a.ts", true), file("b.ts", true));
  act(() => useSharedChanges.getState().ignoreFile(pair.key, file("a.ts", true)));
  expect(screen.getByRole("listitem")).toHaveTextContent("both change 1 file in storefront. They change the same lines.");
  act(() => useSharedChanges.getState().ignoreFile(pair.key, file("b.ts", true)));
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});

it("stays dismissed until the pair shares a further file", async () => {
  share(file("a.ts", true), file("b.ts", false));
  await userEvent.click(screen.getByRole("button", { name: /^Dismiss/ }));
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
  share(file("a.ts", true));
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
  share(file("a.ts", true), file("c.ts", false));
  expect(screen.getByRole("listitem")).toBeInTheDocument();
});

it("comes back when a file starts to overlap after it was dismissed, and not when one stops", async () => {
  share(file("a.ts", true), file("b.ts", false));
  await userEvent.click(screen.getByRole("button", { name: /^Dismiss/ }));
  share(file("a.ts", false), file("b.ts", false));
  share(file("a.ts", true), file("b.ts", false));
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
  share(file("a.ts", true), file("b.ts", true));
  expect(screen.getByRole("listitem")).toHaveTextContent("The same lines in 2 of them.");
});

it("stays dismissed when one of its files stops overlapping", async () => {
  share(file("a.ts", true), file("b.ts", true));
  await userEvent.click(screen.getByRole("button", { name: /^Dismiss/ }));
  share(file("a.ts", false), file("b.ts", true));
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});

it("counts an ignored file again once it overlaps", () => {
  share(file("a.ts", false));
  act(() => useSharedChanges.getState().ignoreFile(pair.key, file("a.ts", false)));
  share(file("a.ts", true));
  expect(screen.getByRole("listitem")).toHaveTextContent("both change 1 file");
});

it("prints one line for a folder that several agents share", async () => {
  show("a", "b", "b2");
  share(file("a.ts", true));
  expect(screen.getByRole("listitem")).toHaveTextContent("Refactor billing and Migrate search / Search tests both change 1 file");
});

it("moves the focus to the next Dismiss, and hands it over after the last one", async () => {
  show("a", "b", "c");
  const changes = { base, leftBranch: null, rightBranch: null, files: [file("a.ts", true)] };
  act(() => useSharedChanges.setState({ byPair: { [pair.key]: changes, [folderPair("/b", "/c").key]: changes } }));
  const dismissButtons = () => screen.getAllByRole("button", { name: /^Dismiss/ });
  await userEvent.click(dismissButtons()[0]);
  expect(dismissButtons()).toHaveLength(1);
  expect(dismissButtons()[0]).toHaveFocus();
  expect(onLastDismissed).not.toHaveBeenCalled();
  await userEvent.click(dismissButtons()[0]);
  expect(onLastDismissed).toHaveBeenCalledOnce();
});
