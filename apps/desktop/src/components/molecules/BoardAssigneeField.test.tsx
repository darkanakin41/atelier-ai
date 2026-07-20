import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BoardAssigneeField } from "./BoardAssigneeField";

describe("BoardAssigneeField", () => {
  it("renders a labelled input with the string value", () => {
    render(<BoardAssigneeField id="x-assignee" value="alice" onChange={vi.fn()} />);
    const input = screen.getByLabelText("Assignee") as HTMLInputElement;
    expect(input.value).toBe("alice");
    expect(input.id).toBe("x-assignee");
  });

  it("renders empty for a non-string value", () => {
    render(<BoardAssigneeField id="x-assignee" value={undefined} onChange={vi.fn()} />);
    expect((screen.getByLabelText("Assignee") as HTMLInputElement).value).toBe("");
  });

  it("emits the raw typed value", () => {
    const onChange = vi.fn();
    render(<BoardAssigneeField id="x-assignee" value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "bob" } });
    expect(onChange).toHaveBeenLastCalledWith("bob");
  });

  it("applies a placeholder when given", () => {
    render(<BoardAssigneeField id="x-assignee" value="" onChange={vi.fn()} placeholder="username or email" />);
    expect(screen.getByLabelText("Assignee")).toHaveAttribute("placeholder", "username or email");
  });
});
