import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TextField } from "./TextField";

describe("TextField", () => {
  it("labels its input and reports each change", async () => {
    const onChange = vi.fn();
    render(<TextField label="Hostname" value="" onChange={onChange} />);
    await userEvent.type(screen.getByLabelText("Hostname"), "a");
    expect(onChange).toHaveBeenCalledWith("a");
  });

  it("shows its error only when there is one", () => {
    const { rerender } = render(<TextField label="Port" value="x" onChange={vi.fn()} />);
    expect(screen.queryByText("Port must be a number")).not.toBeInTheDocument();
    rerender(<TextField label="Port" value="x" onChange={vi.fn()} error="Port must be a number" />);
    expect(screen.getByText("Port must be a number")).toBeInTheDocument();
  });
});
