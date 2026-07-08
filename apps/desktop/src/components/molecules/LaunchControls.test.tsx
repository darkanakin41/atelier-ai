import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { LaunchControls } from "./LaunchControls";
import type { LaunchOptions } from "@/lib/agents";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("LaunchControls", () => {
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

  it("hides Plan mode for an agent without supportsPlanMode", () => {
    render(<LaunchControls agentId="opencode" value={{}} onChange={() => {}} />);
    expect(screen.queryByText("Plan mode")).not.toBeInTheDocument();
  });

  it("shows Plan mode for claude", () => {
    render(<LaunchControls agentId="claude" value={{}} onChange={() => {}} />);
    expect(screen.getByText("Plan mode")).toBeInTheDocument();
  });
});
