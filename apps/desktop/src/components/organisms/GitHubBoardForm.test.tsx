import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GitHubBoardForm } from "./GitHubBoardForm";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select/Switch rely on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("GitHubBoardForm", () => {
  it("renders repo-mode fields by default", () => {
    render(<GitHubBoardForm value={{}} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Owner")).toBeInTheDocument();
    expect(screen.getByLabelText("Repo")).toBeInTheDocument();
    expect(screen.queryByLabelText("Org")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument(); // raw-search toggle is org-mode only
  });

  it("derives org scope from an initial org value", () => {
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Org")).toBeInTheDocument();
    expect(screen.queryByLabelText("Owner")).not.toBeInTheDocument();
  });

  it("emits owner and repo when typed in repo mode", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "acme" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme" });
  });

  it("switches scope to org and drops owner/repo", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "Org" }));
    fireEvent.change(screen.getByLabelText("Org"), { target: { value: "acme" } });
    expect(onChange).toHaveBeenLastCalledWith({ org: "acme" });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty("owner");
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty("repo");
  });

  it("shows the raw-search toggle only in org mode", () => {
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={vi.fn()} />);
    expect(screen.getByRole("switch")).toBeInTheDocument();
  });

  it("switches to raw-search mode and pre-populates it from guided fields", async () => {
    const user = userEvent.setup();
    render(<GitHubBoardForm value={{ org: "acme", state: "open", labels: ["bug"] }} onChange={vi.fn()} />);
    await user.click(screen.getByRole("switch"));
    const textarea = screen.getByLabelText("Search") as HTMLTextAreaElement;
    expect(textarea.value).toBe('is:issue org:"acme" is:open label:"bug"');
  });

  it("calls onChange with { search } when pre-populating on switch to raw mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={onChange} />);
    await user.click(screen.getByRole("switch"));
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(lastCall).toHaveProperty("search");
    expect(lastCall).not.toHaveProperty("state");
  });

  it("switches back to guided mode when the raw-search toggle is turned off", async () => {
    const user = userEvent.setup();
    render(<GitHubBoardForm value={{ org: "acme", search: "is:issue org:acme" }} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Search")).toBeInTheDocument();
    await user.click(screen.getByRole("switch"));
    expect(screen.queryByLabelText("Search")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Org")).toBeInTheDocument();
  });

  it("parses comma-separated labels into an array", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Labels"), { target: { value: "bug, p1" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets", labels: ["bug", "p1"] });
  });

  it("emits ticketNumber when typed", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Ticket Number"), { target: { value: "39" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets", ticketNumber: "39" });
  });

  it("emits state when an option is selected in repo mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    await user.click(screen.getByLabelText("State"));
    await user.click(screen.getByRole("option", { name: "Open" }));
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets", state: "open" });
  });

  it("drops state when the 'Any' option is selected (all -> empty string)", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets", state: "open" }} onChange={onChange} />);
    await user.click(screen.getByLabelText("State"));
    await user.click(screen.getByRole("option", { name: "Any" }));
    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(last).not.toHaveProperty("state");
    expect(last).toEqual({ owner: "acme", repo: "widgets" });
  });

  it("emits milestone when typed", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Milestone"), { target: { value: "v1.0" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets", milestone: "v1.0" });
  });

  it("emits assignee when typed", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "octocat" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets", assignee: "octocat" });
  });

  it("emits milestone in org-guided mode", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Milestone"), { target: { value: "v2.0" } });
    expect(onChange).toHaveBeenLastCalledWith({ org: "acme", milestone: "v2.0" });
  });

  it("emits assignee in org-guided mode", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "octocat" } });
    expect(onChange).toHaveBeenLastCalledWith({ org: "acme", assignee: "octocat" });
  });

  it("switches scope to repo and drops org/search", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ org: "acme", search: "is:issue org:acme" }} onChange={onChange} />);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "Repo" }));
    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(last).not.toHaveProperty("org");
    expect(last).not.toHaveProperty("search");
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Search")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Owner")).toBeInTheDocument();
  });

  it("resets the raw-search toggle after switching scope org->repo->org", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ org: "acme", search: "is:issue org:acme" }} onChange={onChange} />);
    expect(screen.getByLabelText("Search")).toBeInTheDocument();

    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "Repo" }));

    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "Org" }));

    expect(screen.queryByLabelText("Search")).not.toBeInTheDocument();
    expect(screen.getByRole("switch")).not.toBeChecked();
    expect(screen.getByLabelText("Org")).toBeInTheDocument();
  });
});
