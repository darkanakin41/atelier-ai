import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { FileText, Copy } from "lucide-react";
import { RowContextMenu } from "./RowContextMenu";

describe("RowContextMenu", () => {
  it("renders children directly, with no context menu, when actions is not provided", () => {
    render(
      <RowContextMenu>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    expect(screen.queryByText("Open file")).not.toBeInTheDocument();
  });

  it("renders children directly when actions is an empty array", () => {
    render(
      <RowContextMenu actions={[]}>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    expect(screen.queryByText("Open file")).not.toBeInTheDocument();
  });

  it("wraps children in a context menu showing a single action's label and icon", async () => {
    const onClick = vi.fn();
    render(
      <RowContextMenu actions={[{ label: "Open file", icon: FileText, onClick }]}>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    expect(await screen.findByText("Open file")).toBeInTheDocument();
  });

  it("calls the action's onClick when the menu item is clicked", async () => {
    const onClick = vi.fn();
    render(
      <RowContextMenu actions={[{ label: "Open file", icon: FileText, onClick }]}>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    fireEvent.click(await screen.findByText("Open file"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("closes when its row goes out of view and stays closed", async () => {
    const menu = (shown: boolean) => (
      <RowContextMenu shown={shown} actions={[{ label: "Paste", icon: Copy, onClick: vi.fn() }]}>
        <button type="button">row</button>
      </RowContextMenu>
    );
    const { rerender } = render(menu(true));
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    await screen.findByText("Paste");
    rerender(menu(false));
    await waitFor(() => expect(screen.queryByText("Paste")).not.toBeInTheDocument());
    rerender(menu(true));
    expect(screen.queryByText("Paste")).not.toBeInTheDocument();
  });

  it("lists multiple actions in order and calls only the clicked one", async () => {
    const onOpen = vi.fn();
    const onCopy = vi.fn();
    render(
      <RowContextMenu
        actions={[
          { label: "Open file", icon: FileText, onClick: onOpen },
          { label: "Copy path", icon: Copy, onClick: onCopy },
        ]}
      >
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    expect(await screen.findByText("Open file")).toBeInTheDocument();
    expect(screen.getByText("Copy path")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Copy path"));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("passes onCloseAutoFocus through to the menu when it closes", async () => {
    const onCloseAutoFocus = vi.fn();
    render(
      <RowContextMenu actions={[{ label: "Open file", icon: FileText, onClick: vi.fn() }]} onCloseAutoFocus={onCloseAutoFocus}>
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));
    fireEvent.click(await screen.findByText("Open file"));

    await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledTimes(1));
  });

  it("still renders the row's own click behavior when no actions are provided", () => {
    const onSelect = vi.fn();
    render(
      <RowContextMenu>
        <button type="button" onClick={onSelect}>row</button>
      </RowContextMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "row" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("shows an action's shortcut hint and never runs a disabled action", async () => {
    const onOpen = vi.fn();
    render(
      <RowContextMenu
        actions={[
          { label: "Copy path", icon: Copy, onClick: vi.fn(), shortcut: "Ctrl+Shift+C" },
          { label: "Open file", icon: FileText, onClick: onOpen, disabled: true },
        ]}
      >
        <button type="button">row</button>
      </RowContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "row" }));

    expect(await screen.findByText("Ctrl+Shift+C")).toBeInTheDocument();
    const open = screen.getByRole("menuitem", { name: "Open file" });
    expect(open).toHaveAttribute("data-disabled");
    fireEvent.click(open);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
