import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithTooltip } from "@/test/renderWithProviders";
import type { BranchBase } from "@/lib/branchBase";

const { listGitBranches, setBranchBase, toastError } = vi.hoisted(() => ({
  listGitBranches: vi.fn(),
  setBranchBase: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/lib/gitBranches", () => ({ listGitBranches }));
vi.mock("@/lib/branchBase", () => ({ setBranchBase }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { BranchBasePicker } from "./BranchBasePicker";

const current: BranchBase = { branch: "feat/a", base: "origin/main", commit: "a".repeat(40), commits: 1 };
const onChosen = vi.fn();

const renderPicker = (base: Partial<BranchBase> = {}) =>
  renderWithTooltip(<BranchBasePicker folder="/repo" remoteHost="buildbox" current={{ ...current, ...base }} onChosen={onChosen} />);

const optionNames = () => screen.getAllByRole("option").map((option) => option.title);

beforeEach(() => {
  onChosen.mockReset();
  toastError.mockReset();
  setBranchBase.mockReset().mockResolvedValue(undefined);
  listGitBranches.mockReset().mockResolvedValue([
    { name: "feat/a", isRemote: false, isCurrent: true },
    { name: "main", isRemote: false, isCurrent: false },
    { name: "origin/feat/a", isRemote: true, isCurrent: false },
    { name: "origin/main", isRemote: true, isCurrent: false },
  ]);
});

it("lists the local and remote branches on opening, without the one checked out", async () => {
  renderPicker();
  expect(listGitBranches).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Base: origin/main" }));
  await screen.findByRole("listbox");
  expect(listGitBranches).toHaveBeenCalledWith("/repo", "buildbox");
  expect(optionNames()).toEqual(["main", "origin/feat/a", "origin/main"]);
  expect(within(screen.getAllByRole("option")[2]).getByText("current base")).toBeInTheDocument();
});

it("filters and chooses from the keyboard, then reports the saved base", async () => {
  renderPicker();
  await userEvent.click(screen.getByRole("button"));
  await screen.findByRole("listbox");
  await userEvent.keyboard("ORIGIN");
  expect(optionNames()).toEqual(["origin/feat/a", "origin/main"]);
  await userEvent.keyboard("{ArrowDown}");
  expect(screen.getByRole("combobox")).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[1].id);
  await userEvent.keyboard("{Enter}");
  expect(setBranchBase.mock.calls).toEqual([["/repo", "feat/a", "origin/main", "buildbox"]]);
  expect(onChosen).toHaveBeenCalledWith("origin/main");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

it("says that no branch matches", async () => {
  renderPicker();
  await userEvent.click(screen.getByRole("button"));
  await screen.findByRole("listbox");
  await userEvent.keyboard("nothing{Enter}");
  expect(screen.getByText("No branch matches.")).toBeInTheDocument();
  expect(setBranchBase).not.toHaveBeenCalled();
});

it("reports a choice that could not be saved, and stays open", async () => {
  setBranchBase.mockRejectedValue(new Error("config is locked"));
  renderPicker();
  await userEvent.click(screen.getByRole("button"));
  await userEvent.click(await screen.findByRole("option", { name: "main" }));
  expect(toastError).toHaveBeenCalledWith("config is locked");
  expect(onChosen).not.toHaveBeenCalled();
  expect(screen.getByRole("listbox")).toBeInTheDocument();
});

it("asks for a base when none is known", () => {
  renderPicker({ base: null, commit: null });
  expect(screen.getByRole("button", { name: "Choose a base" })).toBeEnabled();
});

it("offers no choice without a branch to keep it with", () => {
  renderPicker({ branch: null });
  expect(screen.getByRole("button", { name: "Base: origin/main" })).toBeDisabled();
});
