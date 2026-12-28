import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { CleanUpPart, FinishState } from "@/lib/finishWorktree";
import { finishState } from "@/test/finishState";
import { useAnnouncer } from "@/store/announcer";
import { renderWithTooltip } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  clean: vi.fn(),
  openUrl: vi.fn(),
  push: vi.fn(),
  busy: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/finishWorktree", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/finishWorktree")>()),
  readFinishState: mocks.read,
  cleanUpWorktree: mocks.clean,
}));
vi.mock("@/lib/worktreeWorkspaces", () => ({
  hasBusyAgent: mocks.busy,
  panesInWorktree: () => [],
  closePanesInWorktree: vi.fn(),
  dropClosedPanes: vi.fn(),
  forgetWorktree: vi.fn(),
}));
vi.mock("@/lib/gitSyncAction", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gitSyncAction")>()),
  pushOfferedBranch: mocks.push,
}));
vi.mock("@/components/organisms/BranchBasePicker", () => ({
  BranchBasePicker: ({ current, onChosen }: { current: { base: string | null }; onChosen: (base: string) => void }) => (
    <button onClick={() => onChosen("x")}>{current.base ?? "Choose a base"}</button>
  ),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mocks.openUrl }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/useLiveLayouts", () => ({ useLiveLayouts: () => ({}) }));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign((select: (s: unknown) => unknown) => select({ workspaces: [] }), { getState: () => ({ workspaces: [], layouts: {} }) }),
}));

import { FinishWorktreeView } from "./FinishWorktreeView";

const handlers = { onClose: vi.fn(), onOpenReview: vi.fn(), onFinished: vi.fn() };
const MERGED = { merge: { kind: "sameChanges" } } as const;

async function open(state: Partial<FinishState> = {}, remoteHost?: string) {
  mocks.read.mockResolvedValue(finishState(state));
  renderWithTooltip(<FinishWorktreeView folder="/repo/wt" remoteHost={remoteHost} {...handlers} />);
  await waitFor(() => expect(screen.queryByRole("list") ?? screen.queryByText(/main folder/)).toBeInTheDocument());
}

const button = (name: string) => screen.queryByRole("button", { name });

function answerCleanUp(done: CleanUpPart[], failed: { part: CleanUpPart; message: string } | null = null) {
  mocks.clean.mockImplementation(async (_plan: unknown, _host: unknown, checkOnly: boolean) =>
    checkOnly ? { done: [], failed: null } : { done, failed });
}

async function cleanUp() {
  await userEvent.click(button("Clean up…")!);
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Clean up" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.busy.mockReturnValue(false);
  mocks.openUrl.mockResolvedValue(undefined);
  mocks.push.mockResolvedValue(undefined);
});

it("starts a pushed branch at the merge, and fetches nothing by itself", async () => {
  await open();
  expect(screen.getByRole("heading", { level: 1, name: "Finish feat/a" })).toBeInTheDocument();
  expect(screen.getAllByText("Done")).toHaveLength(2);
  expect(screen.getAllByRole("listitem").find((item) => item.getAttribute("aria-current") === "step")).toHaveTextContent("Merge into main");
  expect(mocks.read.mock.calls).toEqual([["/repo/wt", undefined, false]]);
});

it("sends uncommitted files to the review", async () => {
  await open({ uncommitted: 2 });
  await userEvent.click(button("Open the review to commit")!);
  expect(handlers.onOpenReview).toHaveBeenCalled();
  expect(button("Remove folder, keep branch")).toBeNull();
});

it("pushes the branch that is shown, on its machine", async () => {
  await open({ remote: { ...finishState().remote!, unpushed: 1 } }, "box");
  await waitFor(() => expect(button("Push")).toBeEnabled(), { timeout: 2000 });
  await userEvent.click(button("Push")!);
  expect(mocks.push).toHaveBeenCalledWith("/repo/wt", "box", "feat/a");
  expect(mocks.read).toHaveBeenCalledTimes(2);
});

it("opens the pull request page of a known host once the branch is there", async () => {
  await open();
  await userEvent.click(button("Open pull request page")!);
  expect(mocks.openUrl).toHaveBeenCalledWith("https://github.com/acme/shop/compare/main...feat/a?expand=1");
});

it("waits for the push before it opens the page", async () => {
  await open({ remote: { ...finishState().remote!, commit: null, unpushed: null } });
  expect(button("Open pull request page")).toBeDisabled();
});

it("offers no page for an unknown host, and no push without a remote", async () => {
  await open({ remote: null });
  expect(button("Open pull request page")).toBeNull();
  expect(button("Push")).toBeNull();
  expect(screen.getByText(/Merge in your own way/)).toBeInTheDocument();
});

it("fetches only when asked to check, then unlocks the clean-up", async () => {
  await open();
  expect(button("Clean up…")).toBeNull();
  mocks.read.mockResolvedValue(finishState(MERGED));
  await userEvent.click(button("Check if merged")!);
  expect(mocks.read).toHaveBeenLastCalledWith("/repo/wt", undefined, true);
  expect(await screen.findByText("Merged into main")).toBeInTheDocument();
  expect(button("Clean up…")).toBeEnabled();
});

it("reads again once another base is chosen", async () => {
  await open({ base: null, merge: { kind: "unknown", reason: "x" } });
  expect(button("Check if merged")).toBeNull();
  await userEvent.click(button("Choose a base")!);
  expect(mocks.read).toHaveBeenCalledTimes(2);
});

it("is locked while an agent works", async () => {
  mocks.busy.mockReturnValue(true);
  await open(MERGED);
  expect(button("Clean up…")).toBeNull();
  expect(screen.getByText("An agent in this folder works or needs you. Wait or stop it first.")).toBeInTheDocument();
});

it("confirms what is there now, not what was read when the view opened", async () => {
  await open(MERGED);
  mocks.read.mockResolvedValue(finishState({ ...MERGED, ignored: { count: 1, names: [".env.new"], id: "new" } }));
  answerCleanUp(["folder", "localBranch"]);
  await userEvent.click(button("Clean up…")!);
  expect(await screen.findByText(".env.new")).toBeInTheDocument();
  await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Clean up" }));
  await waitFor(() => expect(handlers.onFinished).toHaveBeenCalled());
  expect(mocks.clean).toHaveBeenLastCalledWith(expect.objectContaining({ ignoredId: "new" }), undefined, false);
  expect(mocks.toast.success).toHaveBeenCalledWith("Cleaned up feat/a", {
    description: "Folder removed. Local branch deleted. The last commit was aaaaaaaaaa.",
  });
});

it("does not ask when the branch is no longer ready", async () => {
  await open(MERGED);
  mocks.read.mockResolvedValue(finishState({ uncommitted: 1 }));
  await userEvent.click(button("Clean up…")!);
  await screen.findByText("1 uncommitted change.");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(useAnnouncer.getState().message).toMatch(/Commit\. 1 uncommitted change\.$/);
});

it("fetches before it asks to delete branches, and shows that it does", async () => {
  await open(MERGED);
  let answer!: (state: FinishState) => void;
  mocks.read.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await userEvent.click(button("Clean up…")!);
  expect(mocks.read).toHaveBeenLastCalledWith("/repo/wt", undefined, true);
  expect(button("Checking…")).toBeDisabled();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  await act(async () => answer(finishState(MERGED)));
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
});

it("shows the steps again when the fetch finds that the branch is not merged", async () => {
  await open(MERGED);
  mocks.read.mockResolvedValue(finishState());
  await userEvent.click(button("Clean up…")!);
  expect(await screen.findByText("Merge into main")).toBeInTheDocument();
  expect(button("Remove folder, keep branch")).toBeEnabled();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("says that the remote could not be read instead of asking to delete branches", async () => {
  await open(MERGED);
  mocks.read.mockResolvedValue(finishState({ merge: { kind: "unknown", reason: "The remote could not be read: offline" } }));
  await userEvent.click(button("Clean up…")!);
  expect(await screen.findByText(/The remote could not be read: offline/)).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("says why the state could not be read before the clean-up, and offers to try again", async () => {
  await open(MERGED);
  mocks.read.mockRejectedValue(new Error("host is down"));
  await userEvent.click(button("Clean up…")!);
  expect(await screen.findByText(/host is down/)).toBeInTheDocument();
  expect(button("Retry")).toBeEnabled();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("removes only the folder of a branch that is not merged, without a fetch", async () => {
  await open();
  answerCleanUp(["folder"]);
  await userEvent.click(button("Remove folder, keep branch")!);
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove folder" }));
  await waitFor(() => expect(handlers.onFinished).toHaveBeenCalled());
  expect(mocks.read.mock.calls.every(([, , fetch]) => !fetch)).toBe(true);
  expect(mocks.clean.mock.calls.map(([plan, , checkOnly]) => [plan.parts, checkOnly])).toEqual([[["folder"], true], [["folder"], false]]);
});

it("does not turn the removal of a folder into the deletion of branches", async () => {
  await open();
  mocks.read.mockResolvedValue(finishState(MERGED));
  await userEvent.click(button("Remove folder, keep branch")!);
  await waitFor(() => expect(button("Clean up…")).toBeEnabled());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("says what is left after a failure, and tries only that again", async () => {
  await open(MERGED);
  answerCleanUp(["folder"], { part: "localBranch", message: "it is locked" });
  await cleanUp();
  expect(await screen.findByText("Folder removed. The local branch was not deleted.")).toBeInTheDocument();
  expect(screen.getByText("it is locked")).toBeInTheDocument();
  expect(handlers.onFinished).not.toHaveBeenCalled();
  answerCleanUp(["localBranch"]);
  await userEvent.click(button("Try again")!);
  await waitFor(() => expect(handlers.onFinished).toHaveBeenCalled());
  expect(mocks.clean).toHaveBeenLastCalledWith(expect.objectContaining({ parts: ["localBranch"] }), undefined, false);
});

it("says why nothing was deleted, and reads the state again", async () => {
  await open(MERGED);
  mocks.clean.mockRejectedValue(new Error("the branch has a new commit"));
  await cleanUp();
  expect(await screen.findByRole("alert")).toHaveTextContent("the branch has a new commit");
  expect(mocks.read).toHaveBeenCalledTimes(3);
});

it("stays open while it deletes", async () => {
  await open(MERGED);
  let finish!: () => void;
  mocks.clean.mockReturnValue(new Promise((resolve) => (finish = () => resolve({ done: [], failed: null }))));
  await cleanUp();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(handlers.onClose).not.toHaveBeenCalled();
  await act(async () => finish());
  await waitFor(() => expect(button("Back to panes Esc")).toBeEnabled());
  fireEvent.keyDown(window, { key: "Escape" });
  expect(handlers.onClose).toHaveBeenCalled();
});

it("finishes no main folder", async () => {
  await open({ blocker: "mainWorktree" });
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});
