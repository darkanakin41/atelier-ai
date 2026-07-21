import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { HandoffNoteBanner } from "./HandoffNoteBanner";

describe("HandoffNoteBanner", () => {
  it("renders the note text inside a role=status element", () => {
    render(<HandoffNoteBanner note="check the flaky test before merging" onDismiss={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("check the flaky test before merging");
  });

  it("calls onDismiss when the dismiss button is clicked", () => {
    const onDismiss = vi.fn();
    render(<HandoffNoteBanner note="check the flaky test before merging" onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss handoff note" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when there is no note", () => {
    const { container } = render(<HandoffNoteBanner note={undefined} onDismiss={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
