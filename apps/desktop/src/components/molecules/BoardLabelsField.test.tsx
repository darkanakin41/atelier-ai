import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BoardLabelsField } from "./BoardLabelsField";

describe("BoardLabelsField", () => {
  it("renders a labelled input joining the array value", () => {
    render(<BoardLabelsField id="x-labels" value={["bug", "p1"]} onChange={vi.fn()} />);
    const input = screen.getByLabelText("Labels") as HTMLInputElement;
    expect(input.value).toBe("bug, p1");
    expect(input.id).toBe("x-labels");
  });

  it("renders empty for a non-array value", () => {
    render(<BoardLabelsField id="x-labels" value={undefined} onChange={vi.fn()} />);
    expect((screen.getByLabelText("Labels") as HTMLInputElement).value).toBe("");
  });

  it("parses comma-separated input into an array", () => {
    const onChange = vi.fn();
    render(<BoardLabelsField id="x-labels" value={[]} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Labels"), { target: { value: "bug, p1" } });
    expect(onChange).toHaveBeenLastCalledWith(["bug", "p1"]);
  });

  it("emits an empty array when cleared", () => {
    const onChange = vi.fn();
    render(<BoardLabelsField id="x-labels" value={["bug"]} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Labels"), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
