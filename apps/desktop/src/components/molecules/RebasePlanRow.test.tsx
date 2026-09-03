import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RebasePlanRow } from "./RebasePlanRow";

describe("RebasePlanRow", () => {
  it("shows the short hash and message", () => {
    render(
      <RebasePlanRow
        hash="abcdef1234567890"
        message="fix the thing"
        action="pick"
        index={0}
        total={2}
        onActionChange={vi.fn()}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
      />,
    );
    expect(screen.getByText("abcdef1")).toBeInTheDocument();
    expect(screen.getByText("fix the thing")).toBeInTheDocument();
  });

  it("disables move-up for the first row and move-down for the last row", () => {
    render(
      <RebasePlanRow
        hash="aaa"
        message="m"
        action="pick"
        index={0}
        total={2}
        onActionChange={vi.fn()}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Move commit aaa up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move commit aaa down" })).not.toBeDisabled();
  });

  it("enables move-up and disables move-down for the last row", () => {
    render(
      <RebasePlanRow
        hash="bbb"
        message="m"
        action="pick"
        index={1}
        total={2}
        onActionChange={vi.fn()}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Move commit bbb up" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Move commit bbb down" })).toBeDisabled();
  });

  it("calls onMoveUp / onMoveDown when the reorder buttons are clicked", async () => {
    const onMoveUp = vi.fn();
    const onMoveDown = vi.fn();
    render(
      <RebasePlanRow
        hash="ccc"
        message="m"
        action="pick"
        index={1}
        total={3}
        onActionChange={vi.fn()}
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Move commit ccc up" }));
    expect(onMoveUp).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Move commit ccc down" }));
    expect(onMoveDown).toHaveBeenCalled();
  });

  it("calls onActionChange with the selected action", async () => {
    const onActionChange = vi.fn();
    render(
      <RebasePlanRow
        hash="ddd"
        message="m"
        action="pick"
        index={0}
        total={1}
        onActionChange={onActionChange}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("Action for commit ddd"), "squash");
    expect(onActionChange).toHaveBeenCalledWith("squash");
  });

  it("disables the reorder buttons and action select when disabled", () => {
    render(
      <RebasePlanRow
        hash="eee"
        message="m"
        action="pick"
        index={0}
        total={2}
        disabled
        onActionChange={vi.fn()}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Move commit eee down" })).toBeDisabled();
    expect(screen.getByLabelText("Action for commit eee")).toBeDisabled();
  });
});
