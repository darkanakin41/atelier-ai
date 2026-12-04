import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ShortcutList } from "./ShortcutList";
import { shortcutsByScope } from "@/lib/shortcuts";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

beforeEach(() => {
  toastError.mockClear();
});

const globalGroups = () => shortcutsByScope().filter((g) => g.scope === "global");

describe("ShortcutList", () => {
  it("renders each group's title and its shortcuts", () => {
    render(<ShortcutList groups={shortcutsByScope()} />);
    expect(screen.getByText("Global")).toBeInTheDocument();
    expect(screen.getByText("Command palette")).toBeInTheDocument();
  });

  it("renders only the groups it is given", () => {
    render(<ShortcutList groups={shortcutsByScope().filter((g) => g.scope === "global")} />);
    expect(screen.getByText("Command palette")).toBeInTheDocument();
    expect(screen.queryByText("Panes")).not.toBeInTheDocument();
  });

  it("captures a new chord and calls onChange", () => {
    const onChange = vi.fn();
    render(<ShortcutList groups={globalGroups()} onChange={onChange} overrides={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "Change Command palette" }));
    expect(screen.getByText(/Press keys/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "K", ctrlKey: true, shiftKey: true });
    expect(onChange).toHaveBeenCalledWith("command-palette", "Ctrl+Shift+K");
  });

  it("cancels capture on Escape", () => {
    const onChange = vi.fn();
    render(<ShortcutList groups={globalGroups()} onChange={onChange} overrides={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "Change Command palette" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByText(/Press keys/)).not.toBeInTheDocument();
  });

  it("does not accept a conflicting chord", () => {
    const onChange = vi.fn();
    render(<ShortcutList groups={globalGroups()} onChange={onChange} overrides={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "Change Command palette" }));
    fireEvent.keyDown(window, { key: "N", ctrlKey: true, shiftKey: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("Already used by"));
  });

  it("offers reset only for an overridden shortcut", () => {
    const onChange = vi.fn();
    render(<ShortcutList groups={globalGroups()} onChange={onChange} overrides={{ "command-palette": "Ctrl+Shift+K" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Command palette" }));
    expect(onChange).toHaveBeenCalledWith("command-palette", null);
  });
});
