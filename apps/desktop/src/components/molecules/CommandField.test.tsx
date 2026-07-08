import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CommandField } from "./CommandField";

describe("CommandField", () => {
  it("renders a labeled input with the given value and placeholder", () => {
    render(<CommandField id="atelier-run-command" label="Run command" value="npm run dev" onChange={vi.fn()} placeholder="npm run dev" />);
    const input = screen.getByLabelText("Run command");
    expect(input).toHaveValue("npm run dev");
    expect(input).toHaveAttribute("placeholder", "npm run dev");
  });

  it("calls onChange with the new value when edited", () => {
    const onChange = vi.fn();
    render(<CommandField id="atelier-setup-command" label="Setup command" value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Setup command"), { target: { value: "npm install" } });
    expect(onChange).toHaveBeenCalledWith("npm install");
  });
});
