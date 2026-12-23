import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ShortcutsModal } from "./ShortcutsModal";

describe("ShortcutsModal", () => {
  it("renders the context groups", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Global")).toBeInTheDocument();
    expect(screen.getByText("Terminal (when focused)")).toBeInTheDocument();
    expect(screen.getByText("Workspace list (when focused)")).toBeInTheDocument();
    expect(screen.getByText("Pane header")).toBeInTheDocument();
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
      "Increase terminal font size (numpad + too)",
      "Decrease terminal font size (numpad - too; replaces readline undo)",
      "Reset terminal font size (numpad 0 too)",
      "Open link",
    ]) {
      expect(screen.getByText(description)).toBeInTheDocument();
    }
  });

  it("lists the pane-split shortcuts", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Split focused pane right")).toBeInTheDocument();
    expect(screen.getByText("Split focused pane down")).toBeInTheDocument();
    expect(screen.getAllByText("→").length).toBeGreaterThan(0); // Ctrl+Alt+Shift+→ key chip (also used by ←/→ group nav)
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

  it("labels Ctrl+Shift+N as Home, matching the header button and command palette", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Home")).toBeInTheDocument();
  });

  it("lists the sidebar navigation shortcuts (#282)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Focus workspace list")).toBeInTheDocument();
    expect(screen.getByText("Collapse / expand the focused group")).toBeInTheDocument();
    expect(screen.getByText("Jump to a workspace by name")).toBeInTheDocument();
  });

  it("lists the workspace panel shortcuts (#287)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Toggle workspace panel")).toBeInTheDocument();
    expect(screen.getByText("Show or hide the panel on the Diff tab")).toBeInTheDocument();
    expect(screen.getByText("Show or hide the panel on the Files tab")).toBeInTheDocument();
  });

  it("lists the fuzzy file-open shortcut (#291)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Fuzzy file open")).toBeInTheDocument();
  });

  it("marks the Ctrl+V image paste shortcut as experimental (#476)", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText(/image-only clipboard is sent to the agent — experimental/)).toBeInTheDocument();
  });

  it("documents the terminal-safe palette chords and the keys left to the shell", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Command palette").closest("li")).toHaveTextContent("Ctrl+Shift+P/Ctrl+K");
    expect(screen.getByText("Fuzzy file open").closest("li")).toHaveTextContent("Ctrl+Shift+O/Ctrl+P");
    expect(screen.getByText("Sent to the shell, not Atelier").closest("li")).toHaveTextContent("Ctrl+K/Ctrl+P/Ctrl+F");
    expect(screen.getByText("Search terminal output").closest("li")).toHaveTextContent("Ctrl+Shift+F");
  });

  it("lists the workspace-switching shortcuts", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Settings").closest("li")).toHaveTextContent("Ctrl+,");
    expect(screen.getByText(/Switch to the Nth workspace in the sidebar/).closest("li")).toHaveTextContent("Ctrl+1…9");
    expect(screen.getByText(/Switch to recent workspaces/).closest("li")).toHaveTextContent("Ctrl+Tab");
  });

  it("lists pane focus on Ctrl+Alt+Arrow", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText("Focus left pane").closest("li")).toHaveTextContent("Ctrl+Alt+←");
    expect(screen.getByText("Split focused pane right").closest("li")).toHaveTextContent("Ctrl+Shift+Alt+→");
  });

  it("documents the F6 escape from the terminal", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByText(/Move focus between terminal and workspace list/).closest("li")).toHaveTextContent("F6");
  });

  it("keeps a visible close button", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("filters the reference by search", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Search shortcuts"), { target: { value: "copy mode" } });
    expect(screen.getByText("Enter copy mode")).toBeInTheDocument();
    expect(screen.queryByText("Command palette")).not.toBeInTheDocument();
  });

  it("says so when no shortcut matches the search", () => {
    render(<ShortcutsModal open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Search shortcuts"), { target: { value: "zzzz" } });
    expect(screen.getByText("No shortcuts match “zzzz”.")).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    render(<ShortcutsModal open={false} onClose={() => {}} />);
    expect(screen.queryByText("Keyboard Shortcuts")).not.toBeInTheDocument();
  });
});
