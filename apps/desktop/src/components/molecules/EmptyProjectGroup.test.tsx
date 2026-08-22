import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EmptyProjectGroup } from "./EmptyProjectGroup";

describe("EmptyProjectGroup", () => {
  it("renders a New workspace affordance labeled with the project name", () => {
    render(<EmptyProjectGroup projectLabel="Atelier" onNewWorkspace={vi.fn()} />);
    expect(screen.getByText("New workspace")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New workspace in Atelier" })).toBeInTheDocument();
  });

  it("calls onNewWorkspace when clicked", () => {
    const onNewWorkspace = vi.fn();
    render(<EmptyProjectGroup projectLabel="Atelier" onNewWorkspace={onNewWorkspace} />);
    fireEvent.click(screen.getByText("New workspace"));
    expect(onNewWorkspace).toHaveBeenCalledTimes(1);
  });
});
