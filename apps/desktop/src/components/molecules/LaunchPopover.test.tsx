import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, act } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { LaunchPopover } from "./LaunchPopover";

const picker = vi.hoisted(() => ({ props: null as { remoteHost?: string; value?: string; onChange: (id: string) => void } | null }));
vi.mock("@/components/molecules/AccountPicker", () => ({
  AccountPicker: (props: NonNullable<typeof picker.props>) => {
    picker.props = props;
    return <div data-testid="account-picker" />;
  },
}));

function open() {
  fireEvent.click(screen.getByLabelText(/new agent session with options/i));
}

describe("LaunchPopover", () => {
  it("offers the Claude account for this session, preselected from the defaults, and launches with the pick", () => {
    const onLaunch = vi.fn();
    render(<LaunchPopover agentId="claude" remoteHost="prod" defaults={{ accountId: "p-1" }} onLaunch={onLaunch} onSaveDefault={vi.fn()} />);
    open();
    expect(picker.props?.remoteHost).toBe("prod");
    expect(picker.props?.value).toBe("p-1");
    act(() => picker.props!.onChange("p-2"));
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    expect(onLaunch).toHaveBeenCalledWith({ accountId: "p-2" });
  });

  it("offers no account for another agent", () => {
    render(<LaunchPopover agentId="opencode" defaults={{}} onLaunch={vi.fn()} onSaveDefault={vi.fn()} />);
    open();
    expect(screen.queryByTestId("account-picker")).not.toBeInTheDocument();
  });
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
