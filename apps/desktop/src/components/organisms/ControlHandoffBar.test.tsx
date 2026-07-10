import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ControlHandoffBar } from "./ControlHandoffBar";

describe("ControlHandoffBar", () => {
  it("shows 'watching' and a 'Take control' button when not in control", () => {
    render(
      <ControlHandoffBar
        isController={false}
        canTakeControl
        busy={false}
        onTakeControl={vi.fn()}
        onReleaseControl={vi.fn()}
      />,
    );

    expect(screen.getByText("WATCHING (READ-ONLY)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Take control" })).toBeInTheDocument();
  });

  it("shows 'in control' and a 'Release control' button when controlling", () => {
    render(
      <ControlHandoffBar
        isController
        canTakeControl
        busy={false}
        onTakeControl={vi.fn()}
        onReleaseControl={vi.fn()}
      />,
    );

    expect(screen.getByText("IN CONTROL")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Release control" })).toBeInTheDocument();
  });

  it("calls onTakeControl when the button is clicked while watching", () => {
    const onTakeControl = vi.fn();
    render(
      <ControlHandoffBar
        isController={false}
        canTakeControl
        busy={false}
        onTakeControl={onTakeControl}
        onReleaseControl={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Take control" }));

    expect(onTakeControl).toHaveBeenCalledTimes(1);
  });

  it("calls onReleaseControl when the button is clicked while controlling", () => {
    const onReleaseControl = vi.fn();
    render(
      <ControlHandoffBar
        isController
        canTakeControl
        busy={false}
        onTakeControl={vi.fn()}
        onReleaseControl={onReleaseControl}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Release control" }));

    expect(onReleaseControl).toHaveBeenCalledTimes(1);
  });

  it("disables the button while busy", () => {
    render(
      <ControlHandoffBar
        isController={false}
        canTakeControl
        busy
        onTakeControl={vi.fn()}
        onReleaseControl={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Take control" })).toBeDisabled();
  });

  it("disables 'Take control' when this machine can't take control", () => {
    render(
      <ControlHandoffBar
        isController={false}
        canTakeControl={false}
        busy={false}
        onTakeControl={vi.fn()}
        onReleaseControl={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Take control" })).toBeDisabled();
  });

  it("does not disable 'Release control' based on canTakeControl", () => {
    render(
      <ControlHandoffBar
        isController
        canTakeControl={false}
        busy={false}
        onTakeControl={vi.fn()}
        onReleaseControl={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Release control" })).not.toBeDisabled();
  });
});
