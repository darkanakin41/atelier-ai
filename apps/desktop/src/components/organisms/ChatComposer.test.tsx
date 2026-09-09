import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockViewSkills = vi.fn();
const mockSkillRows = [
  { name: "vault-search", description: "Recall notes by topic", badge: "local" as const },
  { name: "capture-note", description: "Save a permanent note", badge: "local" as const },
];
vi.mock("@/store/skills", () => ({
  useSkills: (sel: (s: unknown) => unknown) =>
    sel({ rows: mockSkillRows, status: "idle", view: mockViewSkills }),
}));

const { ChatComposer } = await import("./ChatComposer");

describe("ChatComposer", () => {
  it("sends the trimmed text and clears the field on click", () => {
    const onSend = vi.fn();
    render(<ChatComposer onSend={onSend} />);
    const input = screen.getByLabelText("Message Claude");
    fireEvent.change(input, { target: { value: "  hello  " } });
    fireEvent.click(screen.getByLabelText("Send message"));
    expect(onSend).toHaveBeenCalledWith("hello");
    expect(input).toHaveValue("");
  });

  it("sends on Enter without Shift", () => {
    const onSend = vi.fn();
    render(<ChatComposer onSend={onSend} />);
    const input = screen.getByLabelText("Message Claude");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("hi");
  });

  it("does not send on Shift+Enter (newline instead)", () => {
    const onSend = vi.fn();
    render(<ChatComposer onSend={onSend} />);
    const input = screen.getByLabelText("Message Claude");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not send an empty or whitespace-only message", () => {
    const onSend = vi.fn();
    render(<ChatComposer onSend={onSend} />);
    fireEvent.click(screen.getByLabelText("Send message"));
    const input = screen.getByLabelText("Message Claude");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not send while disabled", () => {
    const onSend = vi.fn();
    render(<ChatComposer onSend={onSend} disabled />);
    const input = screen.getByLabelText("Message Claude");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(input).toBeDisabled();
  });

  it("shows no approval affordance by default", () => {
    render(<ChatComposer onSend={vi.fn()} />);
    expect(screen.queryByText(/approve/i)).not.toBeInTheDocument();
  });

  it("shows 'Approve & run' when awaitingApproval, and calls onApprove when clicked", () => {
    const onApprove = vi.fn();
    render(<ChatComposer onSend={vi.fn()} awaitingApproval onApprove={onApprove} />);
    fireEvent.click(screen.getByText(/approve & run/i));
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it("does not show the approval affordance when awaitingApproval is true but no onApprove handler is given", () => {
    render(<ChatComposer onSend={vi.fn()} awaitingApproval />);
    expect(screen.queryByText(/approve/i)).not.toBeInTheDocument();
  });

  it("shows the Send button (not Stop) by default", () => {
    render(<ChatComposer onSend={vi.fn()} />);
    expect(screen.getByLabelText("Send message")).toBeInTheDocument();
    expect(screen.queryByLabelText("Stop")).not.toBeInTheDocument();
  });

  it("shows the Stop button instead of Send while working, and calls onStop when clicked (chat mode's equivalent of Terminal's Ctrl+C)", () => {
    const onStop = vi.fn();
    render(<ChatComposer onSend={vi.fn()} working onStop={onStop} />);
    expect(screen.queryByLabelText("Send message")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Stop"));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("shows Send, not Stop, when working is true but no onStop handler is given", () => {
    render(<ChatComposer onSend={vi.fn()} working />);
    expect(screen.getByLabelText("Send message")).toBeInTheDocument();
    expect(screen.queryByLabelText("Stop")).not.toBeInTheDocument();
  });

  describe("slash skill autocomplete", () => {
    it("loads skills for the given folder on mount", () => {
      mockViewSkills.mockClear();
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      expect(mockViewSkills).toHaveBeenCalledWith("chat", "/p", null);
    });

    it("does not load skills when no folder is given", () => {
      mockViewSkills.mockClear();
      render(<ChatComposer onSend={vi.fn()} />);
      expect(mockViewSkills).not.toHaveBeenCalled();
    });

    it("shows no menu for plain text", () => {
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "hello" } });
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("shows matching skills when typing '/'", () => {
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "/vault" } });
      expect(screen.getByText("/vault-search")).toBeInTheDocument();
      expect(screen.queryByText("/capture-note")).not.toBeInTheDocument();
    });

    it("closes the menu once a space is typed (into the skill's own arguments)", () => {
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "/vault-search something" } });
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("Enter selects the active suggestion (fills the composer) instead of sending, while the menu is open", () => {
      const onSend = vi.fn();
      render(<ChatComposer onSend={onSend} folder="/p" />);
      const input = screen.getByLabelText("Message Claude");
      fireEvent.change(input, { target: { value: "/vault" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onSend).not.toHaveBeenCalled();
      expect(input).toHaveValue("/vault-search ");
    });

    it("ArrowDown/ArrowUp move the active suggestion", () => {
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      const input = screen.getByLabelText("Message Claude");
      fireEvent.change(input, { target: { value: "/" } });
      expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(input, { key: "ArrowUp" });
      expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    });

    it("Escape closes the menu but keeps what was typed", () => {
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      const input = screen.getByLabelText("Message Claude");
      fireEvent.change(input, { target: { value: "/vault" } });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(input).toHaveValue("/vault");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("re-opens the menu once typing resumes after an Escape", () => {
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      const input = screen.getByLabelText("Message Claude");
      fireEvent.change(input, { target: { value: "/vault" } });
      fireEvent.keyDown(input, { key: "Escape" });
      fireEvent.change(input, { target: { value: "/vaul" } });
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    it("Enter after Escape sends the text instead of selecting a suggestion", () => {
      const onSend = vi.fn();
      render(<ChatComposer onSend={onSend} folder="/p" />);
      const input = screen.getByLabelText("Message Claude");
      fireEvent.change(input, { target: { value: "/vault" } });
      fireEvent.keyDown(input, { key: "Escape" });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith("/vault");
    });

    describe("with a filter matching no skills", () => {
      it("does not throw on Enter or the arrow keys, and keeps the typed text", () => {
        render(<ChatComposer onSend={vi.fn()} folder="/p" />);
        const input = screen.getByLabelText("Message Claude");
        fireEvent.change(input, { target: { value: "/nonexistent" } });
        expect(screen.getByText("No matching skills.")).toBeInTheDocument();
        expect(() => {
          fireEvent.keyDown(input, { key: "ArrowDown" });
          fireEvent.keyDown(input, { key: "ArrowUp" });
        }).not.toThrow();
        expect(input).toHaveValue("/nonexistent");
      });

      it("Enter sends the typed text rather than indexing an empty suggestion list", () => {
        const onSend = vi.fn();
        render(<ChatComposer onSend={onSend} folder="/p" />);
        const input = screen.getByLabelText("Message Claude");
        fireEvent.change(input, { target: { value: "/nonexistent" } });
        expect(() => fireEvent.keyDown(input, { key: "Enter" })).not.toThrow();
        expect(onSend).toHaveBeenCalledWith("/nonexistent");
      });
    });

    it("clicking a suggestion fills the composer with '/name '", () => {
      render(<ChatComposer onSend={vi.fn()} folder="/p" />);
      fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "/" } });
      fireEvent.click(screen.getByText("/capture-note"));
      expect(screen.getByLabelText("Message Claude")).toHaveValue("/capture-note ");
    });
  });
});
