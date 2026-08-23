import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { RootSwitcher } from "./RootSwitcher";

const ROOTS = ["/repo/app", "/repo/shared"];

describe("RootSwitcher", () => {
  it("renders every root's basename as a button", () => {
    render(<RootSwitcher roots={ROOTS} activeRoot="/repo/app" onSelect={vi.fn()} />);
    expect(screen.getByRole("button", { name: "app" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "shared" })).toBeInTheDocument();
  });

  it("marks the active root with aria-current", () => {
    render(<RootSwitcher roots={ROOTS} activeRoot="/repo/shared" onSelect={vi.fn()} />);
    expect(screen.getByRole("button", { name: "shared" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "app" })).not.toHaveAttribute("aria-current");
  });

  it("calls onSelect with the clicked root's full path", () => {
    const onSelect = vi.fn();
    render(<RootSwitcher roots={ROOTS} activeRoot="/repo/app" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "shared" }));
    expect(onSelect).toHaveBeenCalledWith("/repo/shared");
  });

  it("shows the root's full path in a tooltip", async () => {
    render(<RootSwitcher roots={ROOTS} activeRoot="/repo/app" onSelect={vi.fn()} />);
    screen.getByRole("button", { name: "shared" }).focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("/repo/shared");
  });
});
