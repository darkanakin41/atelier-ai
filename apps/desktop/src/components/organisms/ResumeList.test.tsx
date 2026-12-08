import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ResumeList } from "./ResumeList";
import { sampleResumeItems, makeResumeItem } from "@/test/liveSessionFixtures";
import type { ResumeFilter, ResumeItem } from "@/lib/resumeItems";

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

function Harness(props: { items: ResumeItem[]; layout?: "table" | "compact" | "rail"; onOpen: (i: ResumeItem) => void; onDismiss: (i: ResumeItem) => void }) {
  const [filter, setFilter] = useState<ResumeFilter>("all");
  return <ResumeList {...props} filter={filter} onFilterChange={setFilter} />;
}

function setup(items = sampleResumeItems(), layout?: "table" | "compact" | "rail") {
  const onOpen = vi.fn();
  const onDismiss = vi.fn();
  render(<Harness items={items} layout={layout} onOpen={onOpen} onDismiss={onDismiss} />);
  return { onOpen, onDismiss };
}

function rowNames(): string[] {
  return within(screen.getByRole("list"))
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label")?.split(",")[0] ?? "");
}

describe("ResumeList", () => {
  it("shows the first page of every kind with its count and a Show more button", async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByRole("heading", { level: 2, name: "Resume" })).toBeInTheDocument();
    expect(screen.getByText("10 items")).toBeInTheDocument();
    expect(rowNames()).toEqual([
      "Open api-gateway",
      "Open docs-refresh",
      "Recreate pr-733-review",
      "Open foundry",
      "Open sentry-intake",
      "Recreate release-2.45",
      "Open k8s-upgrade",
      "Open vigil",
    ]);

    await user.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(rowNames()).toHaveLength(10);
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).not.toBeInTheDocument();
  });

  it("filters by kind", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Projects" }));
    expect(rowNames()).toEqual(["Open foundry", "Open vigil", "Open scratch"]);
    await user.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Closed" }));
    expect(rowNames()).toEqual(["Recreate pr-733-review", "Recreate release-2.45"]);
  });

  it("searches, focuses search on /, and clears it on Escape without letting Escape through", async () => {
    const user = userEvent.setup();
    setup();
    const search = screen.getByRole("searchbox", { name: "Search workspaces, projects and closed workspaces" });

    fireEvent.keyDown(document.body, { key: "/" });
    expect(search).toHaveFocus();

    await user.type(search, "vigil");
    expect(rowNames()).toEqual(["Recreate pr-733-review", "Open vigil"]);

    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(outer).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", outer);
  });

  it("does not steal / typed into another field", () => {
    setup();
    const other = document.createElement("input");
    document.body.appendChild(other);
    other.focus();
    fireEvent.keyDown(other, { key: "/" });
    expect(other).toHaveFocus();
    other.remove();
  });

  it("says when nothing matches", async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText('Nothing matches "zzz".')).toBeInTheDocument();
  });

  it("says what shows up here when there is no history, and when a filter is empty", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ResumeList items={[]} filter="all" onFilterChange={vi.fn()} onOpen={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByText("Closed workspaces and past projects show up here.")).toBeInTheDocument();
    unmount();

    setup([makeResumeItem()]);
    await user.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Closed" }));
    expect(screen.getByText("No closed workspaces.")).toBeInTheDocument();
  });

  it("opens a row, and removes only a closed row on Delete", async () => {
    const user = userEvent.setup();
    const { onOpen, onDismiss } = setup();
    await user.click(screen.getByRole("button", { name: /^Open docs-refresh/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "docs-refresh" }));

    fireEvent.keyDown(screen.getByRole("button", { name: /^Open docs-refresh/ }), { key: "Delete" });
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("button", { name: /^Recreate pr-733-review/ }), { key: "Delete" });
    expect(onDismiss).toHaveBeenCalledWith(expect.objectContaining({ id: "pr-733" }));
  });

  it("uses a type dropdown when compact", () => {
    setup(undefined, "compact");
    expect(screen.getByRole("combobox", { name: "Show" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Show" })).not.toBeInTheDocument();
  });

  it("puts search above the filter as a rail, without the keyboard hint", () => {
    setup(undefined, "rail");
    expect(screen.getByRole("group", { name: "Show" })).toBeInTheDocument();
    expect(screen.queryByText(/Enter opens/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Open foundry/ })).toHaveTextContent("Project · forge");
  });
});
