import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { FileText } from "lucide-react";
import { RowContextMenu } from "./RowContextMenu";

describe("RowContextMenu", () => {
  it("renders children directly, with no context menu, when action is not provided", () => {
    render(
      <RowContextMenu>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    expect(screen.queryByText("Open file")).not.toBeInTheDocument();
  });

  it("wraps children in a context menu showing the action's label and icon when action is provided", async () => {
    const onClick = vi.fn();
    render(
      <RowContextMenu action={{ label: "Open file", icon: FileText, onClick }}>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    expect(await screen.findByText("Open file")).toBeInTheDocument();
  });

  it("calls the action's onClick when the menu item is clicked", async () => {
    const onClick = vi.fn();
    render(
      <RowContextMenu action={{ label: "Open file", icon: FileText, onClick }}>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    fireEvent.click(await screen.findByText("Open file"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("still renders the row's own click behavior when no action is provided", () => {
    const onSelect = vi.fn();
    render(
      <RowContextMenu>
        <button type="button" onClick={onSelect}>row</button>
      </RowContextMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "row" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
