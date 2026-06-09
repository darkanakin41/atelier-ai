import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JiraBoardForm } from "./JiraBoardForm";

beforeAll(() => {
  // jsdom lacks these APIs that Radix relies on.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("JiraBoardForm", () => {
  it("renders guided fields by default", () => {
    render(<JiraBoardForm value={{}} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Project")).toBeInTheDocument();
    expect(screen.getByLabelText("Status")).toBeInTheDocument();
    expect(screen.getByLabelText("Assignee")).toBeInTheDocument();
    expect(screen.getByLabelText("Sprint")).toBeInTheDocument();
    expect(screen.getByLabelText("Labels")).toBeInTheDocument();
    expect(screen.queryByLabelText("JQL")).not.toBeInTheDocument();
  });

  it("switches to JQL mode when the switch is toggled on", async () => {
    const user = userEvent.setup();
    render(<JiraBoardForm value={{}} onChange={vi.fn()} />);
    await user.click(screen.getByRole("switch"));
    expect(screen.getByLabelText("JQL")).toBeInTheDocument();
    expect(screen.queryByLabelText("Project")).not.toBeInTheDocument();
  });

  it("pre-populates JQL from guided fields on switch to JQL mode", async () => {
    const user = userEvent.setup();
    render(<JiraBoardForm value={{ project: "FOO", status: "In Progress" }} onChange={vi.fn()} />);
    await user.click(screen.getByRole("switch"));
    const textarea = screen.getByLabelText("JQL") as HTMLTextAreaElement;
    expect(textarea.value).toContain('project = "FOO"');
    expect(textarea.value).toContain('status = "In Progress"');
  });

  it("calls onChange with { jql } when pre-populating on switch to JQL mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<JiraBoardForm value={{ project: "FOO" }} onChange={onChange} />);
    await user.click(screen.getByRole("switch"));
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(lastCall).toHaveProperty("jql");
    expect(lastCall).not.toHaveProperty("project");
  });

  it("switches back to guided mode when JQL toggle is turned off", async () => {
    const user = userEvent.setup();
    render(<JiraBoardForm value={{ jql: 'project = "FOO"' }} onChange={vi.fn()} />);
    expect(screen.getByLabelText("JQL")).toBeInTheDocument();
    await user.click(screen.getByRole("switch"));
    expect(screen.queryByLabelText("JQL")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Project")).toBeInTheDocument();
  });

  it("emits project when typed in guided mode", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "FOO" } });
    expect(onChange).toHaveBeenLastCalledWith({ project: "FOO" });
  });

  it("emits status when typed in guided mode", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "In Progress" } });
    expect(onChange).toHaveBeenLastCalledWith({ status: "In Progress" });
  });

  it("emits assignee when typed in guided mode", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "jsmith" } });
    expect(onChange).toHaveBeenLastCalledWith({ assignee: "jsmith" });
  });

  it("emits sprint when typed in guided mode", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Sprint"), { target: { value: "Sprint 3" } });
    expect(onChange).toHaveBeenLastCalledWith({ sprint: "Sprint 3" });
  });

  it("parses comma-separated labels into an array", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{ project: "FOO" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Labels"), { target: { value: "bug, p1" } });
    expect(onChange).toHaveBeenLastCalledWith({ project: "FOO", labels: ["bug", "p1"] });
  });

  it("calls onChange with jql key when typing in JQL mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<JiraBoardForm value={{ jql: "" }} onChange={onChange} />);
    await user.type(screen.getByLabelText("JQL"), "project = FOO");
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(lastCall).toHaveProperty("jql");
  });

  it("renders Ticket Key field in guided mode", () => {
    render(<JiraBoardForm value={{}} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Ticket Key")).toBeInTheDocument();
  });

  it("emits ticketKey when typed in guided mode", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Ticket Key"), { target: { value: "TRS-1234" } });
    expect(onChange).toHaveBeenLastCalledWith({ ticketKey: "TRS-1234" });
  });

  it("includes issueKey clause in JQL when ticketKey is set and mode toggles to JQL", async () => {
    const user = userEvent.setup();
    render(<JiraBoardForm value={{ ticketKey: "FOO-5" }} onChange={vi.fn()} />);
    await user.click(screen.getByRole("switch"));
    const textarea = screen.getByLabelText("JQL") as HTMLTextAreaElement;
    expect(textarea.value).toContain('issueKey = "FOO-5"');
  });
});
