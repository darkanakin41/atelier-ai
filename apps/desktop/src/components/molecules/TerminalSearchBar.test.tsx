import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { DEFAULT_SEARCH_TOGGLES } from "@/lib/terminalSearch";
import { TerminalSearchBar } from "./TerminalSearchBar";

function setup(over: Partial<Parameters<typeof TerminalSearchBar>[0]> = {}) {
  const props = {
    query: "foo",
    onQueryChange: vi.fn(),
    status: "1 / 3",
    hasResults: true,
    toggles: DEFAULT_SEARCH_TOGGLES,
    onTogglesChange: vi.fn(),
    onNext: vi.fn(),
    onPrev: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  render(<TerminalSearchBar {...props} />);
  return props;
}

describe("TerminalSearchBar", () => {
  it("focuses the labelled input on mount and reports query changes", () => {
    const props = setup();
    const input = screen.getByRole("textbox", { name: "Search terminal" });
    expect(input).toHaveFocus();

    fireEvent.change(input, { target: { value: "bar" } });

    expect(props.onQueryChange).toHaveBeenCalledWith("bar");
  });

  it("renders the status text", () => {
    setup({ status: "No results" });
    expect(screen.getByRole("status")).toHaveTextContent("No results");
  });

  it("Enter goes to the next match, Shift+Enter to the previous, Escape closes", () => {
    const props = setup();
    const input = screen.getByRole("textbox", { name: "Search terminal" });

    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onNext).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(props.onPrev).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Match case", "caseSensitive"],
    ["Match whole word", "wholeWord"],
    ["Use regular expression", "regex"],
  ] as const)("the %s toggle reflects and flips only %s", (name, key) => {
    const props = setup({ toggles: { ...DEFAULT_SEARCH_TOGGLES, [key]: true } });
    const toggle = screen.getByRole("button", { name });
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(toggle);

    expect(props.onTogglesChange).toHaveBeenCalledWith({ ...DEFAULT_SEARCH_TOGGLES, [key]: false });
  });

  it("disables Previous/Next without results", () => {
    setup({ hasResults: false });
    expect(screen.getByRole("button", { name: "Previous (Shift+Enter)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next (Enter)" })).toBeDisabled();
  });

  it("wires Previous/Next/Close buttons", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: "Previous (Shift+Enter)" }));
    fireEvent.click(screen.getByRole("button", { name: "Next (Enter)" }));
    fireEvent.click(screen.getByRole("button", { name: "Close (Escape)" }));
    expect(props.onPrev).toHaveBeenCalledTimes(1);
    expect(props.onNext).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});
