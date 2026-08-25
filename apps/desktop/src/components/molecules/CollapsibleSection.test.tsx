import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CollapsibleSection } from "@/components/molecules/CollapsibleSection";

describe("CollapsibleSection", () => {
  it("expands by default", () => {
    render(
      <CollapsibleSection title="Environment variables">
        <p>content</p>
      </CollapsibleSection>,
    );
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Environment variables" })).toHaveAttribute("aria-expanded", "true");
  });

  it("collapses by default when defaultCollapsed is set", () => {
    render(
      <CollapsibleSection title="Launch defaults" defaultCollapsed>
        <p>content</p>
      </CollapsibleSection>,
    );
    expect(screen.queryByText("content")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Launch defaults" })).toHaveAttribute("aria-expanded", "false");
  });

  it("toggles content visibility on click", async () => {
    const user = userEvent.setup();
    render(
      <CollapsibleSection title="Launch defaults" defaultCollapsed>
        <p>content</p>
      </CollapsibleSection>,
    );
    await user.click(screen.getByRole("button", { name: "Launch defaults" }));
    expect(screen.getByText("content")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Launch defaults" }));
    expect(screen.queryByText("content")).not.toBeInTheDocument();
  });
});
