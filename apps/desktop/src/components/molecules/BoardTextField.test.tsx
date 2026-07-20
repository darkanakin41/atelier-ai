import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BoardTextField } from "./BoardTextField";

describe("BoardTextField", () => {
  it("renders a labelled input reflecting a string value", () => {
    render(<BoardTextField id="x-milestone" label="Milestone" value="v2" onChange={vi.fn()} />);
    const input = screen.getByLabelText("Milestone") as HTMLInputElement;
    expect(input.value).toBe("v2");
    expect(input.id).toBe("x-milestone");
  });

  it("renders empty for a non-string value", () => {
    render(<BoardTextField id="x-milestone" label="Milestone" value={undefined} onChange={vi.fn()} />);
    expect((screen.getByLabelText("Milestone") as HTMLInputElement).value).toBe("");
  });

  it("emits the raw typed value", () => {
    const onChange = vi.fn();
    render(<BoardTextField id="x-milestone" label="Milestone" value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Milestone"), { target: { value: "v3" } });
    expect(onChange).toHaveBeenLastCalledWith("v3");
  });

  it("renders the placeholder when provided", () => {
    render(<BoardTextField id="x-ticket" label="Ticket Number" value="" onChange={vi.fn()} placeholder="39" />);
    expect((screen.getByLabelText("Ticket Number") as HTMLInputElement).placeholder).toBe("39");
  });
});
