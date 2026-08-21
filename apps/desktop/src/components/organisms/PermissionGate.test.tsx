import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockWrite } = vi.hoisted(() => ({ mockWrite: vi.fn() }));
vi.mock("@/lib/SessionManager", () => ({
  default: { write: mockWrite },
}));

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: mockToastError },
}));

import { PermissionGate } from "./PermissionGate";

const YES_NO_SCREEN = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";

beforeEach(() => {
  mockWrite.mockClear();
  mockToastError.mockClear();
});

describe("PermissionGate", () => {
  it("shows a generic label when toolName is unavailable", () => {
    render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
    expect(screen.getByText("Needs you")).toBeInTheDocument();
  });

  it("shows the tool name in the label when available", () => {
    render(<PermissionGate ptyId="p1" toolName="Write" getScreen={() => YES_NO_SCREEN} />);
    expect(screen.getByText("Needs you — Write")).toBeInTheDocument();
  });

  it("shows the basename of a file-path target", () => {
    render(
      <PermissionGate ptyId="p1" toolName="Write" toolTarget="/a/b/SessionPane.tsx" getScreen={() => YES_NO_SCREEN} />,
    );
    expect(screen.getByText("SessionPane.tsx")).toBeInTheDocument();
  });

  it("omits the target line entirely when toolTarget is unavailable", () => {
    render(<PermissionGate ptyId="p1" toolName="Write" getScreen={() => YES_NO_SCREEN} />);
    expect(screen.queryByText("SessionPane.tsx")).not.toBeInTheDocument();
  });

  it("approve writes the keystrokes computed from the current screen", async () => {
    render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(mockWrite).toHaveBeenCalledWith("p1", "1\r");
  });

  it("deny selects the numbered 'No' option directly, not by replaying arrow presses", async () => {
    render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
    await userEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(mockWrite).toHaveBeenCalledWith("p1", "2\r");
  });

  it("does not write anything when the prompt shape can't be confidently read", async () => {
    render(<PermissionGate ptyId="p1" getScreen={() => "Do you want to proceed? (y/n)\n"} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("reads the screen fresh at click time, not at render time", async () => {
    let screenText = "  1. Yes\n  2. No\n"; // no cursor yet
    render(<PermissionGate ptyId="p1" getScreen={() => screenText} />);
    screenText = YES_NO_SCREEN; // cursor now visible on Yes
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(mockWrite).toHaveBeenCalledWith("p1", "1\r");
  });

  it("calls onResolved once real keystrokes were sent, so the parent can dismiss immediately", async () => {
    const onResolved = vi.fn();
    render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} onResolved={onResolved} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onResolved).toHaveBeenCalledTimes(1);
  });

  it("does not call onResolved when the prompt shape can't be confidently read", async () => {
    const onResolved = vi.fn();
    render(
      <PermissionGate ptyId="p1" getScreen={() => "Do you want to proceed? (y/n)\n"} onResolved={onResolved} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("shows a toast when the prompt shape can't be confidently read", async () => {
    render(<PermissionGate ptyId="p1" getScreen={() => "Do you want to proceed? (y/n)\n"} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(mockToastError).toHaveBeenCalledTimes(1);
    expect(mockToastError.mock.calls[0][0]).toMatch(/approve\/deny it directly in the terminal/i);
  });
});
