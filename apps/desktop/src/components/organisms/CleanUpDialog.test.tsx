import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { FinishState } from "@/lib/finishWorktree";
import { finishState } from "@/test/finishState";
import { CleanUpDialog } from "./CleanUpDialog";

const onConfirm = vi.fn();
const onClose = vi.fn();

function open(state: Partial<FinishState> = {}, props: Partial<React.ComponentProps<typeof CleanUpDialog>> = {}) {
  render(
    <CleanUpDialog
      state={finishState({ merge: { kind: "sameChanges" }, ...state })}
      offersBranches
      machine="This machine"
      paneCount={1}
      onConfirm={onConfirm}
      onClose={onClose}
      {...props}
    />,
  );
}

const box = (name: string) => screen.getByRole("checkbox", { name });
const confirm = (name = "Clean up") => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => vi.clearAllMocks());

it("lists each thing with its place, and leaves the branch on origin unticked", async () => {
  open({ ignored: { count: 2, names: [".env.local", "var/"], id: "" } });
  expect(box("Remove the folder")).toBeChecked();
  expect(box("Delete the local branch")).toBeChecked();
  expect(box("Delete the branch on origin")).not.toBeChecked();
  expect(screen.getByText("/repo/wt, on This machine")).toBeInTheDocument();
  expect(screen.getByText("feat/a, 3 commits, all in main")).toBeInTheDocument();
  expect(screen.getByText("2 items that Git ignores are deleted too")).toBeInTheDocument();
  expect(screen.getByText(".env.local, var/")).toBeInTheDocument();
  expect(screen.getByText("1 pane is open here. It closes, and cannot be reopened.")).toBeInTheDocument();
  await confirm();
  expect(onConfirm).toHaveBeenCalledWith(["folder", "localBranch"]);
});

it("deletes the branch on origin only when it is ticked", async () => {
  open();
  await userEvent.click(box("Delete the branch on origin"));
  await confirm();
  expect(onConfirm).toHaveBeenCalledWith(["folder", "localBranch", "remoteBranch"]);
});

it("removes only the folder when the local branch is unticked", async () => {
  open();
  await userEvent.click(box("Delete the local branch"));
  await confirm();
  expect(onConfirm).toHaveBeenCalledWith(["folder"]);
});

it("deletes only the branch on origin, without a warning about files that stay", async () => {
  open({ ignored: { count: 1, names: [".env.local"], id: "" } });
  await userEvent.click(box("Delete the branch on origin"));
  await userEvent.click(box("Remove the folder"));
  expect(screen.queryByText(".env.local")).not.toBeInTheDocument();
  await confirm();
  expect(onConfirm).toHaveBeenCalledWith(["remoteBranch"]);
});

it("does not delete the branch on origin once it is unticked again", async () => {
  open();
  await userEvent.click(box("Delete the branch on origin"));
  await userEvent.click(box("Delete the branch on origin"));
  await confirm();
  expect(onConfirm).toHaveBeenCalledWith(["folder", "localBranch"]);
});

it("keeps the local branch with the folder", async () => {
  open();
  await userEvent.click(box("Remove the folder"));
  expect(box("Delete the local branch")).toBeDisabled();
  expect(box("Delete the local branch")).not.toBeChecked();
  expect(screen.queryByText(/pane is open here/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Clean up" })).toBeDisabled();
});

it("does not offer a branch on origin that has other commits, and says so", () => {
  const { remote } = finishState();
  open({ remote: { ...remote!, deletable: false } });
  expect(box("Delete the branch on origin")).toBeDisabled();
  expect(screen.getByText("origin/feat/a has commits that this folder does not have.")).toBeInTheDocument();
});

it("hides the branch on origin when it is not there", () => {
  open({ remote: { ...finishState().remote!, commit: null } });
  expect(screen.queryByRole("checkbox", { name: "Delete the branch on origin" })).not.toBeInTheDocument();
});

it("removes only the folder of a branch that is not merged, with the same warning", async () => {
  open({ ignored: { count: 1, names: [".env.local"], id: "" } }, { offersBranches: false });
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.getByText("The branch feat/a and its commits stay.")).toBeInTheDocument();
  expect(screen.getByText("1 item that Git ignores is deleted too")).toBeInTheDocument();
  await confirm("Remove folder");
  expect(onConfirm).toHaveBeenCalledWith(["folder"]);
});

it("deletes nothing when cancelled", async () => {
  open();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onConfirm).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});
