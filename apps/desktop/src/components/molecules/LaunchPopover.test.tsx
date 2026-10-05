import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { LaunchPopover } from "./LaunchPopover";

function open() {
  fireEvent.click(screen.getByLabelText(/new agent session with options/i));
}

describe("LaunchPopover", () => {
  it("launches with save-default off: onLaunch called once, onSaveDefault not called", () => {
    const onLaunch = vi.fn();
    const onSaveDefault = vi.fn();
    render(<LaunchPopover agentId="claude" defaults={{}} onLaunch={onLaunch} onSaveDefault={onSaveDefault} />);

    open();
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));

    expect(onLaunch).toHaveBeenCalledTimes(1);
    expect(onLaunch).toHaveBeenCalledWith({});
    expect(onSaveDefault).not.toHaveBeenCalled();
  });

  it("launches with save-default on: calls both onSaveDefault and onLaunch", () => {
    const onLaunch = vi.fn();
    const onSaveDefault = vi.fn();
    render(<LaunchPopover agentId="claude" defaults={{}} onLaunch={onLaunch} onSaveDefault={onSaveDefault} />);

    open();
    fireEvent.click(screen.getByLabelText(/save as workspace default/i));
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));

    expect(onSaveDefault).toHaveBeenCalledTimes(1);
    expect(onSaveDefault).toHaveBeenCalledWith({});
    expect(onLaunch).toHaveBeenCalledTimes(1);
    expect(onLaunch).toHaveBeenCalledWith({});
  });

  it("closes the popover after launch", () => {
    render(<LaunchPopover agentId="claude" defaults={{}} onLaunch={vi.fn()} onSaveDefault={vi.fn()} />);

    open();
    expect(screen.getByLabelText(/save as workspace default/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));

    expect(screen.queryByLabelText(/save as workspace default/i)).not.toBeInTheDocument();
  });

  it("resets save-default toggle when the popover is reopened", () => {
    const onLaunch = vi.fn();
    const onSaveDefault = vi.fn();
    render(<LaunchPopover agentId="claude" defaults={{}} onLaunch={onLaunch} onSaveDefault={onSaveDefault} />);

    open();
    fireEvent.click(screen.getByLabelText(/save as workspace default/i));
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));

    expect(onSaveDefault).toHaveBeenCalledTimes(1);
    onLaunch.mockClear();
    onSaveDefault.mockClear();

    open();
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));

    expect(onLaunch).toHaveBeenCalledTimes(1);
    expect(onSaveDefault).not.toHaveBeenCalled();
  });
});
