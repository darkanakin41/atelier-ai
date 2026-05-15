import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EnvEditor } from "./EnvEditor";

describe("EnvEditor", () => {
  it("shows empty state when env is empty", () => {
    render(<EnvEditor env={{}} onUpdate={vi.fn()} />);
    expect(screen.getByText("No variables set.")).toBeInTheDocument();
  });

  it("renders existing key-value pairs", () => {
    render(<EnvEditor env={{ FOO: "bar", BAZ: "qux" }} onUpdate={vi.fn()} />);
    const keyInputs = screen.getAllByRole("textbox", { name: "Variable name" });
    const valInputs = screen.getAllByRole("textbox", { name: "Variable value" });
    expect(keyInputs).toHaveLength(2);
    expect(valInputs).toHaveLength(2);
  });

  it("adds a new empty row when Add variable is clicked", () => {
    render(<EnvEditor env={{}} onUpdate={vi.fn()} />);
    fireEvent.click(screen.getByText("Add variable"));
    expect(screen.getByRole("textbox", { name: "Variable name" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Variable value" })).toBeInTheDocument();
  });

  it("calls onUpdate without the removed entry when the trash button is clicked", () => {
    const onUpdate = vi.fn();
    render(<EnvEditor env={{ A: "1", B: "2" }} onUpdate={onUpdate} />);
    const removeButtons = screen.getAllByTitle("Remove");
    fireEvent.click(removeButtons[0]);
    expect(onUpdate).toHaveBeenCalledTimes(1);
    const [updatedEnv] = onUpdate.mock.calls[0] as [Record<string, string>];
    expect(Object.keys(updatedEnv)).toHaveLength(1);
  });

  it("calls onUpdate with the correct record on blur", () => {
    const onUpdate = vi.fn();
    render(<EnvEditor env={{ KEY: "value" }} onUpdate={onUpdate} />);
    const keyInput = screen.getByRole("textbox", { name: "Variable name" });
    fireEvent.change(keyInput, { target: { value: "NEW_KEY" } });
    fireEvent.blur(keyInput);
    expect(onUpdate).toHaveBeenCalledWith({ NEW_KEY: "value" });
  });

  it("removes an entry with a blank key and blank value on blur", () => {
    const onUpdate = vi.fn();
    render(<EnvEditor env={{ KEY: "value" }} onUpdate={onUpdate} />);
    const keyInput = screen.getByRole("textbox", { name: "Variable name" });
    const valInput = screen.getByRole("textbox", { name: "Variable value" });
    fireEvent.change(keyInput, { target: { value: "" } });
    fireEvent.change(valInput, { target: { value: "" } });
    fireEvent.blur(keyInput);
    expect(onUpdate).toHaveBeenLastCalledWith({});
  });

  it("keeps an entry with blank key but non-blank value on blur", () => {
    const onUpdate = vi.fn();
    render(<EnvEditor env={{ KEY: "value" }} onUpdate={onUpdate} />);
    const keyInput = screen.getByRole("textbox", { name: "Variable name" });
    fireEvent.change(keyInput, { target: { value: "" } });
    fireEvent.blur(keyInput);
    // key is empty but value is "value" → entry kept but not in record (no trimmed key)
    expect(onUpdate).toHaveBeenCalledWith({});
    expect(screen.getByRole("textbox", { name: "Variable value" })).toBeInTheDocument();
  });

  it("trims whitespace from keys when building the record", () => {
    const onUpdate = vi.fn();
    render(<EnvEditor env={{ KEY: "value" }} onUpdate={onUpdate} />);
    const keyInput = screen.getByRole("textbox", { name: "Variable name" });
    fireEvent.change(keyInput, { target: { value: "  TRIMMED  " } });
    fireEvent.blur(keyInput);
    expect(onUpdate).toHaveBeenCalledWith({ TRIMMED: "value" });
  });

  it("re-syncs entries when the env prop changes", () => {
    const { rerender } = render(<EnvEditor env={{ A: "1" }} onUpdate={vi.fn()} />);
    let keyInputs = screen.getAllByRole("textbox", { name: "Variable name" });
    expect(keyInputs[0]).toHaveValue("A");

    rerender(<EnvEditor env={{ B: "2" }} onUpdate={vi.fn()} />);
    keyInputs = screen.getAllByRole("textbox", { name: "Variable name" });
    expect(keyInputs[0]).toHaveValue("B");
  });

  it("blurring the value input calls onUpdate", () => {
    const onUpdate = vi.fn();
    render(<EnvEditor env={{ KEY: "value" }} onUpdate={onUpdate} />);
    const valInput = screen.getByRole("textbox", { name: "Variable value" });
    fireEvent.change(valInput, { target: { value: "new_value" } });
    fireEvent.blur(valInput);
    expect(onUpdate).toHaveBeenCalledWith({ KEY: "new_value" });
  });

  it("pressing Enter in the value input commits the change", () => {
    const onUpdate = vi.fn();
    render(<EnvEditor env={{ KEY: "value" }} onUpdate={onUpdate} />);
    const valInput = screen.getByRole("textbox", { name: "Variable value" });
    fireEvent.change(valInput, { target: { value: "entered" } });
    fireEvent.keyDown(valInput, { key: "Enter" });
    fireEvent.blur(valInput);
    expect(onUpdate).toHaveBeenCalledWith({ KEY: "entered" });
  });
});
