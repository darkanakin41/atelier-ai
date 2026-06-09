import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GitLabBoardForm } from "./GitLabBoardForm";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("GitLabBoardForm", () => {
  it("emits projectId when a project id is typed", () => {
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Project ID"), { target: { value: "42" } });
    expect(onChange).toHaveBeenLastCalledWith({ projectId: "42" });
  });

  it("switches scope to group and drops projectId", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "42" }} onChange={onChange} />);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "Group" }));
    fireEvent.change(screen.getByLabelText("Group ID"), { target: { value: "platform" } });
    expect(onChange).toHaveBeenLastCalledWith({ groupId: "platform" });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty("projectId");
  });

  it("parses comma-separated labels into an array", () => {
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Labels"), { target: { value: "bug, p1" } });
    expect(onChange).toHaveBeenLastCalledWith({ projectId: "1", labels: ["bug", "p1"] });
  });

  it("omits labels when the input is empty", () => {
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1", labels: ["bug"] }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Labels"), { target: { value: "" } });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty("labels");
  });

  it("adds a state when one is selected", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1" }} onChange={onChange} />);
    await user.click(screen.getAllByRole("combobox")[1]);
    await user.click(screen.getByRole("option", { name: "Closed" }));
    expect(onChange).toHaveBeenLastCalledWith({ projectId: "1", state: "closed" });
  });

  it("omits state when Any is selected", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1", state: "closed" }} onChange={onChange} />);
    await user.click(screen.getAllByRole("combobox")[1]);
    await user.click(screen.getByRole("option", { name: "Any" }));
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty("state");
  });

  it("emits milestone when typed", () => {
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Milestone"), { target: { value: "v2" } });
    expect(onChange).toHaveBeenLastCalledWith({ projectId: "1", milestone: "v2" });
  });

  it("emits search when typed", () => {
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "crash" } });
    expect(onChange).toHaveBeenLastCalledWith({ projectId: "1", search: "crash" });
  });

  it("emits assignee when typed", () => {
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "alice" } });
    expect(onChange).toHaveBeenLastCalledWith({ projectId: "1", assignee: "alice" });
  });

  it("derives group scope from an initial groupId value", () => {
    render(<GitLabBoardForm value={{ groupId: "g" }} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Group ID")).toBeInTheDocument();
    expect(screen.queryByLabelText("Project ID")).not.toBeInTheDocument();
  });

  it("emits ticketNumber when typed", () => {
    const onChange = vi.fn();
    render(<GitLabBoardForm value={{ projectId: "1" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Ticket Number"), { target: { value: "39" } });
    expect(onChange).toHaveBeenLastCalledWith({ projectId: "1", ticketNumber: "39" });
  });
});
