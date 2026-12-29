import { describe, it, expect, vi, beforeAll } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { LaunchControls } from "./LaunchControls";
import type { LaunchOptions } from "@/lib/agents";
import { useSettings } from "@/store/settings";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("LaunchControls", () => {
  it("offers Chat only with the setting on, for an agent that has it", () => {
    const onChange = vi.fn();
    const { rerender } = render(<LaunchControls agentId="claude" value={{}} onChange={onChange} />);
    expect(screen.queryByLabelText("Chat")).not.toBeInTheDocument();
    act(() => useSettings.setState({ chatSessions: true }));
    fireEvent.click(screen.getByLabelText("Chat"));
    expect(onChange).toHaveBeenCalledWith({ chat: true });
    expect(screen.queryByText(/On this machine only/)).not.toBeInTheDocument();
    rerender(<LaunchControls agentId="opencode" value={{}} onChange={onChange} />);
    expect(screen.getByText(/On this machine only/)).toBeInTheDocument();
    rerender(<LaunchControls agentId="codex" value={{}} onChange={onChange} />);
    expect(screen.queryByLabelText("Chat")).not.toBeInTheDocument();
    act(() => useSettings.setState({ chatSessions: false }));
  });

  it("toggling plan mode emits planMode:true", () => {
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{}} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(/plan mode/i));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ planMode: true }));
  });

  it("typing extra args emits extraArgs", () => {
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/extra arguments/i), { target: { value: "--verbose" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ extraArgs: "--verbose" }));
  });

  it("renders a custom model in the custom text field", () => {
    render(<LaunchControls agentId="claude" value={{ model: "claude-opus-4-8" }} onChange={() => {}} />);
    expect(screen.getByLabelText(/custom model/i)).toHaveValue("claude-opus-4-8");
  });

  it("typing in the custom model field emits model:<value>", () => {
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{ model: "claude-custom" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/custom model/i), { target: { value: "claude-opus-4-8" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: "claude-opus-4-8" }));
  });

  it("clearing the custom model field emits model:undefined, not the No-model sentinel (#507)", () => {
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{ model: "claude-custom" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/custom model/i), { target: { value: "" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: undefined }));
  });

  it("toggling plan mode when on emits planMode:false", () => {
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{ planMode: true }} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(/plan mode/i));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ planMode: false }));
  });

  it("selecting Custom… with no model reveals the custom model input", async () => {
    const user = userEvent.setup();
    render(<LaunchControls agentId="claude" value={{}} onChange={() => {}} />);
    expect(screen.queryByLabelText(/custom model/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Custom…" }));
    expect(screen.getByLabelText(/custom model/i)).toBeInTheDocument();
  });

  it("selecting an alias after custom mode hides the custom input and emits the alias", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    // Stateful wrapper so value updates when onChange fires (controlled component)
    function Wrapper() {
      const [value, setValue] = useState<LaunchOptions>({ model: "claude-custom" });
      return <LaunchControls agentId="claude" value={value} onChange={(v) => { setValue(v); onChange(v); }} />;
    }
    render(<Wrapper />);
    expect(screen.getByLabelText(/custom model/i)).toBeInTheDocument();
    // Select an alias — customMode resets, parent value updates, custom input disappears
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Sonnet" }));
    expect(screen.queryByLabelText(/custom model/i)).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: "sonnet" }));
  });

  it("selecting an alias emits model:<alias>", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{}} onChange={onChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Opus" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: "opus" }));
  });

  it("selecting Default emits model:undefined", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{ model: "opus" }} onChange={onChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Default" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: undefined }));
  });

  it("selecting No model emits model:'' while a project value is inherited (#507)", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <LaunchControls
        agentId="claude"
        value={{}}
        onChange={onChange}
        inheritedProject={{ model: "opus" }}
      />,
    );
    // The select shows the inherited alias, not "Default", before the click.
    expect(screen.getByText("Opus")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "No model" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: "" }));
  });

  it("selecting No model emits model:'' even when this level already has its own explicit model (#507)", async () => {
    // Reproduces the workspace-dialog case: workspace already overrides the
    // project's model, so there is no inherited badge/source in play — the
    // fix must not depend on one to offer an explicit "no model" choice.
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <LaunchControls
        agentId="claude"
        value={{ model: "sonnet" }}
        onChange={onChange}
        inheritedProject={{ model: "opus" }}
      />,
    );
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "No model" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: "" }));
  });

  it("selecting No model emits model:'' with no inherited props passed at all (LaunchPopover surface, #507)", async () => {
    // LaunchPopover seeds `value` with the already-resolved defaults and
    // passes no inheritedProject/inheritedGlobal, so the fix must not
    // require either prop to make the choice available.
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<LaunchControls agentId="claude" value={{ model: "opus" }} onChange={onChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "No model" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: "" }));
  });

  it("selecting Default after No model emits model:undefined, restoring inheritance", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Wrapper() {
      const [value, setValue] = useState<LaunchOptions>({});
      return (
        <LaunchControls
          agentId="claude"
          value={value}
          onChange={(v) => { setValue(v); onChange(v); }}
          inheritedProject={{ model: "opus" }}
        />
      );
    }
    render(<Wrapper />);
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "No model" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ model: "" }));

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Default" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ model: undefined }));
  });

  it("hides Plan mode for an agent without supportsPlanMode", () => {
    render(<LaunchControls agentId="opencode" value={{}} onChange={() => {}} />);
    expect(screen.queryByText("Plan mode")).not.toBeInTheDocument();
  });

  it("shows Plan mode for claude", () => {
    render(<LaunchControls agentId="claude" value={{}} onChange={() => {}} />);
    expect(screen.getByText("Plan mode")).toBeInTheDocument();
  });

  it("shows a From project badge for a field inherited from the project", () => {
    render(
      <LaunchControls
        agentId="claude"
        value={{}}
        onChange={() => {}}
        inheritedProject={{ planMode: true }}
      />,
    );
    expect(screen.getByText("From project")).toBeInTheDocument();
  });

  it("shows a From global defaults badge for a field inherited only from global defaults", () => {
    render(
      <LaunchControls
        agentId="claude"
        value={{}}
        onChange={() => {}}
        inheritedGlobal={{ planMode: true }}
      />,
    );
    expect(screen.getByText("From global defaults")).toBeInTheDocument();
  });

  it("prefers the project's value over the global default when both set the same field", () => {
    render(
      <LaunchControls
        agentId="claude"
        value={{}}
        onChange={() => {}}
        inheritedProject={{ planMode: true }}
        inheritedGlobal={{ planMode: false }}
      />,
    );
    expect(screen.getByText("From project")).toBeInTheDocument();
    expect(screen.queryByText("From global defaults")).not.toBeInTheDocument();
  });

  it("shows no inherited badge once the value itself sets the field", () => {
    render(
      <LaunchControls
        agentId="claude"
        value={{ planMode: false }}
        onChange={() => {}}
        inheritedProject={{ planMode: true }}
        inheritedGlobal={{ planMode: true }}
      />,
    );
    expect(screen.queryByText("From project")).not.toBeInTheDocument();
    expect(screen.queryByText("From global defaults")).not.toBeInTheDocument();
  });

  it("shows the global default model as the selected alias when neither this level nor the project override it", () => {
    render(
      <LaunchControls agentId="claude" value={{}} onChange={() => {}} inheritedGlobal={{ model: "opus" }} />,
    );
    expect(screen.getByText("Opus")).toBeInTheDocument();
    expect(screen.getByText("From global defaults")).toBeInTheDocument();
  });

  it("greys out and pre-fills the custom model input from the global default", () => {
    render(
      <LaunchControls
        agentId="claude"
        value={{}}
        onChange={() => {}}
        inheritedGlobal={{ model: "claude-opus-4-8" }}
      />,
    );
    expect(screen.getByLabelText(/custom model/i)).toHaveValue("claude-opus-4-8");
  });

  it("shows the global default extra args as the input's value with a From global defaults badge", () => {
    render(
      <LaunchControls
        agentId="claude"
        value={{}}
        onChange={() => {}}
        inheritedGlobal={{ extraArgs: "--verbose" }}
      />,
    );
    expect(screen.getByLabelText(/extra arguments/i)).toHaveValue("--verbose");
    expect(screen.getByText("From global defaults")).toBeInTheDocument();
  });
});
