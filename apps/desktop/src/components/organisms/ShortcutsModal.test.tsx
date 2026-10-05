import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ShortcutsModal } from "./ShortcutsModal";

describe("ShortcutsModal", () => {
  it("renders the context groups", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Global")).toBeInTheDocument();
    expect(screen.getByText("Terminal")).toBeInTheDocument();
    expect(screen.getByText("Copy mode")).toBeInTheDocument();
  });

  it("lists the recently added terminal and copy-mode shortcuts", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Enter copy mode")).toBeInTheDocument();
    expect(screen.getByText("Insert line break (don't submit)")).toBeInTheDocument();
    expect(
      screen.getByText("Paste (an image-only clipboard is sent to the agent — experimental)")
    ).toBeInTheDocument();
    expect(screen.getByText("Yank selection to clipboard")).toBeInTheDocument();
    expect(screen.getByText("Space")).toBeInTheDocument(); // Ctrl+Shift+Space key chip
  });

  it("lists the terminal clipboard, font zoom and link shortcuts", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    for (const description of [
      "Copy selection",
      "Paste text",
      "Increase terminal font size",
      "Decrease terminal font size (replaces readline undo)",
      "Reset terminal font size",
      "Open link",
    ]) {
      expect(screen.getByText(description)).toBeInTheDocument();
    }
  });

  it("lists the pane-split shortcuts", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Split focused pane right")).toBeInTheDocument();
    expect(screen.getByText("Split focused pane down")).toBeInTheDocument();
    expect(screen.getAllByText("→").length).toBeGreaterThan(0); // Ctrl+Alt+→ key chip (also used by ←/→ group nav)
  });

  it("describes both new-session shortcuts as splitting right, matching the store", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("New agent session (split right)")).toBeInTheDocument();
    expect(screen.getByText("New terminal (split right)")).toBeInTheDocument();
  });

  it("lists the close-focused-pane shortcut", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Close pane")).toBeInTheDocument();
  });

  it("labels Ctrl+Shift+N as Dashboard, matching the header button and command palette", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("lists the sidebar navigation shortcuts (#282)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Focus workspace list")).toBeInTheDocument();
    expect(screen.getByText("Collapse / expand the focused group")).toBeInTheDocument();
    expect(screen.getByText("Jump to a workspace by name (when focused)")).toBeInTheDocument();
  });

  it("lists the workspace panel shortcuts (#287)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Toggle workspace panel")).toBeInTheDocument();
    expect(screen.getByText("Open panel on the Diff tab")).toBeInTheDocument();
    expect(screen.getByText("Open panel on the Files tab")).toBeInTheDocument();
  });

  it("lists the fuzzy file-open shortcut (#291)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Fuzzy file open")).toBeInTheDocument();
  });

  it("marks the Ctrl+V image paste shortcut as experimental (#476)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText(/image-only clipboard is sent to the agent — experimental/)).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    render(<ShortcutsModal open={false} onClose={() => {}} />);
    expect(screen.queryByText("Keyboard Shortcuts")).not.toBeInTheDocument();
  });
});
