import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const disk = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = disk.get;
    set = disk.set;
    save = disk.save;
  },
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { useProjects } from "@/store/projects";
import { useSnippets } from "@/store/snippets";
import { SnippetsSettings } from "./SnippetsSettings";

beforeEach(() => {
  toastError.mockReset();
  disk.set.mockReset().mockResolvedValue(undefined);
  disk.save.mockReset().mockResolvedValue(undefined);
  useProjects.setState({ projects: [{ id: "p1", name: "storefront", folders: [], defaultAgentId: "claude", createdAt: 0 }] });
  useSnippets.setState({
    loaded: true,
    snippets: [
      { id: "s1", name: "Plan", text: "Plan {{area}}", createdAt: 0 },
      { id: "s2", name: "Review", text: "Review it", projectId: "p1", createdAt: 0, lastUsedAt: Date.now() },
      { id: "s3", name: "Orphan", text: "x", projectId: "deleted", createdAt: 0 },
    ],
  });
});

const snippets = () => useSnippets.getState().snippets;

describe("SnippetsSettings", () => {
  it("lists the snippets with their project and last use", () => {
    render(<SnippetsSettings />);
    const rows = within(screen.getByRole("list", { name: "Snippets" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Reviewstorefrontused just nowEditDelete",
      "OrphanAll projectsnever usedEditDelete",
      "PlanAll projectsnever usedEditDelete",
    ]);
  });

  it("creates the first snippet from the empty state, and puts the focus on the new button", async () => {
    useSnippets.setState({ snippets: [] });
    const user = userEvent.setup();
    render(<SnippetsSettings />);
    await user.click(screen.getByRole("button", { name: "New snippet" }));

    const dialog = screen.getByRole("dialog", { name: "New snippet" });
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(within(dialog).getByText(/Line breaks become spaces/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Name"), "Start");
    expect(save).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Text"), "   ");
    expect(save).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Text"), "Read it");
    await user.selectOptions(within(dialog).getByLabelText("Project"), "storefront");
    await user.click(save);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(snippets()).toEqual([expect.objectContaining({ name: "Start", text: "   Read it", projectId: "p1" })]);
    await waitFor(() => expect(screen.getByRole("button", { name: "New snippet" })).toHaveFocus());
  });

  it("edits a snippet, and gives the focus back", async () => {
    const user = userEvent.setup();
    render(<SnippetsSettings />);
    await user.click(screen.getByRole("button", { name: "Edit Review" }));
    const dialog = screen.getByRole("dialog", { name: "Edit snippet" });
    expect(within(dialog).getByLabelText("Text")).toHaveValue("Review it");
    await user.selectOptions(within(dialog).getByLabelText("Project"), "All projects");
    await user.type(within(dialog).getByLabelText("Name"), " all{Enter}");

    await waitFor(() => expect(screen.getByRole("button", { name: "Edit Review all" })).toHaveFocus());
    expect(snippets().find((s) => s.id === "s2")).toMatchObject({ name: "Review all", text: "Review it", projectId: undefined });
  });

  it("keeps what was typed when the save fails", async () => {
    disk.save.mockRejectedValueOnce(new Error("disk full"));
    const user = userEvent.setup();
    render(<SnippetsSettings />);
    await user.click(screen.getByRole("button", { name: "New snippet" }));
    await user.type(screen.getByLabelText("Name"), "Start");
    await user.type(screen.getByLabelText("Text"), "Read it");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(screen.getByLabelText("Text")).toHaveValue("Read it");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("closes only the dialog on Escape", async () => {
    const onEscape = vi.fn();
    window.addEventListener("keydown", onEscape);
    const user = userEvent.setup();
    render(<SnippetsSettings />);
    await user.click(screen.getByRole("button", { name: "Edit Plan" }));
    onEscape.mockClear();
    await user.keyboard("{Escape}");
    window.removeEventListener("keydown", onEscape);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onEscape).not.toHaveBeenCalled();
  });

  it("asks before it deletes", async () => {
    const user = userEvent.setup();
    render(<SnippetsSettings />);
    await user.click(screen.getByRole("button", { name: "Delete Plan" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(snippets()).toHaveLength(3);
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete Plan" })).toHaveFocus());

    await user.click(screen.getByRole("button", { name: "Delete Plan" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(snippets().map((s) => s.id)).toEqual(["s2", "s3"]));
    await waitFor(() => expect(screen.getByRole("button", { name: "New snippet" })).toHaveFocus());
  });

  it("says when a snippet could not be deleted", async () => {
    disk.save.mockRejectedValueOnce(new Error("disk full"));
    const user = userEvent.setup();
    render(<SnippetsSettings />);
    await user.click(screen.getByRole("button", { name: "Delete Plan" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Couldn't delete the snippet", { description: "disk full" }));
    expect(snippets()).toHaveLength(3);
  });
});
