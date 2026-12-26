import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { FileDiff } from "@/lib/gitDiff";
import { folderPair, sharedFileId, type SharedFileView } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import { SharedFileNotices } from "./SharedFileNotices";

const { mockReadGitDiff } = vi.hoisted(() => ({ mockReadGitDiff: vi.fn() }));
vi.mock("@/lib/gitDiff", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gitDiff")>()),
  readGitDiff: mockReadGitDiff,
}));
vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

const pair = folderPair("/a", "/b");
const base = "a".repeat(40);
const view = (extra: Partial<SharedFileView> = {}, overlaps = true): SharedFileView => ({
  pair,
  base,
  file: { leftPath: "a.ts", rightPath: "a.ts", overlaps },
  path: "a.ts",
  folder: "/a",
  otherName: "Migrate search",
  otherPath: "a.ts",
  otherFolder: "/b",
  otherBranch: "feat/search",
  ...extra,
});
const diffOf = (path: string, content: string): FileDiff => ({
  path,
  status: "M",
  staged: false,
  hunks: [{ header: "@@ -1 +1 @@", lines: [{ origin: "+", content, oldLineno: null, newLineno: 1 }] }],
});

beforeEach(() => {
  mockReadGitDiff.mockReset();
  useSharedChanges.setState({ ignored: {} });
});

it("warns about the same lines, with the other agent and its branch", () => {
  render(<SharedFileNotices shared={[view()]} onIgnored={vi.fn()} />);
  expect(screen.getByText("Migrate search is changing this file too")).toBeInTheDocument();
  expect(
    screen.getByText("On feat/search, in another worktree. Both change the same lines, so expect a conflict when you merge."),
  ).toBeInTheDocument();
});

it("is quiet about separate parts, and gives the other name of a renamed file", () => {
  render(<SharedFileNotices shared={[view({ otherPath: "b.ts", otherBranch: null }, false)]} onIgnored={vi.fn()} />);
  expect(screen.getByText("Migrate search changes another part of this file.")).toBeInTheDocument();
  expect(screen.getByText("In another worktree. There, the file is b.ts.")).toBeInTheDocument();
  expect(screen.queryByText(/conflict/)).not.toBeInTheDocument();
});

it("ignores this file for this pair", async () => {
  const onIgnored = vi.fn();
  render(<SharedFileNotices shared={[view()]} onIgnored={onIgnored} />);
  await userEvent.click(screen.getByRole("button", { name: /^Ignore this file/ }));
  expect(useSharedChanges.getState().ignored).toEqual({ [pair.key]: [sharedFileId(view().file)] });
  expect(onIgnored).toHaveBeenCalled();
});

it("shows both versions side by side, each under its own path, and gives the focus back", async () => {
  mockReadGitDiff.mockImplementation((folder: string) =>
    Promise.resolve(folder === "/a" ? [diffOf("a.ts", "own change")] : [diffOf("b.ts", "their change")]),
  );
  render(<SharedFileNotices shared={[view({ otherPath: "b.ts" })]} onIgnored={vi.fn()} />);
  const button = screen.getByRole("button", { name: /^See its changes/ });
  await userEvent.click(button);
  const dialog = screen.getByRole("dialog");
  expect(await within(dialog).findByText("own change")).toBeInTheDocument();
  expect(await within(dialog).findByText("their change")).toBeInTheDocument();
  expect(mockReadGitDiff.mock.calls).toEqual([["/a", "all", base], ["/b", "all", base]]);
  expect(dialog).toHaveAccessibleDescription("Both change the same lines. Each side shows the changes since the commit both branches share.");
  expect(within(dialog).getByText("Migrate search · b.ts")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(button).toHaveFocus());
});

it("says so when the other change is not in the diff", async () => {
  mockReadGitDiff.mockImplementation((folder: string) => Promise.resolve(folder === "/a" ? [diffOf("a.ts", "own")] : [diffOf("x.ts", "x")]));
  render(<SharedFileNotices shared={[view()]} onIgnored={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: /^See its changes/ }));
  expect(await screen.findByText(/What Migrate search changed is outside its workspace folder, or was undone since/)).toBeInTheDocument();
  expect(screen.getByText("This workspace has no change to this file.")).toBeInTheDocument();
});
