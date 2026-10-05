import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AddLogPaneField } from "./AddLogPaneField";

describe("AddLogPaneField", () => {
  it("renders inside a card like its sibling tool sections", () => {
    render(<AddLogPaneField onAdd={vi.fn()} />);
    expect(screen.getByTestId("add-log-pane-card")).toContainElement(screen.getByLabelText("Log pane command"));
  });

  it("renders a labeled command input", () => {
    render(<AddLogPaneField onAdd={vi.fn()} />);
    expect(screen.getByLabelText("Log pane command")).toBeInTheDocument();
  });

  it("disables the submit button until a command is typed", () => {
    render(<AddLogPaneField onAdd={vi.fn()} />);
    expect(screen.getByText("Add log pane")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Log pane command"), { target: { value: "tail -f build.log" } });
    expect(screen.getByText("Add log pane")).not.toBeDisabled();
  });

  it("calls onAdd with the trimmed command and clears the field", () => {
    const onAdd = vi.fn();
    render(<AddLogPaneField onAdd={onAdd} />);
    fireEvent.change(screen.getByLabelText("Log pane command"), { target: { value: "  tail -f build.log  " } });
    fireEvent.click(screen.getByText("Add log pane"));
    expect(onAdd).toHaveBeenCalledWith("tail -f build.log");
    expect(screen.getByLabelText("Log pane command")).toHaveValue("");
  });

  it("does not call onAdd for a whitespace-only command", () => {
    const onAdd = vi.fn();
    render(<AddLogPaneField onAdd={onAdd} />);
    fireEvent.change(screen.getByLabelText("Log pane command"), { target: { value: "   " } });
    expect(screen.getByText("Add log pane")).toBeDisabled();
    expect(onAdd).not.toHaveBeenCalled();
  });
});
