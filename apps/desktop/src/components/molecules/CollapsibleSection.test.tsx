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

  it("does not mount its children until first expanded when defaultCollapsed is set", () => {
    render(
      <CollapsibleSection title="Launch defaults" defaultCollapsed>
        <p>content</p>
      </CollapsibleSection>,
    );
    // Not mounted at all yet — a defaultCollapsed section's children (e.g. a
    // Git Panel list that fetches on mount) shouldn't do any work until the
    // user actually opens the section.
    expect(screen.queryByText("content")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Launch defaults" })).toHaveAttribute("aria-expanded", "false");
  });

  it("mounts on first expand, then stays mounted (hidden via CSS) on re-collapse", async () => {
    const user = userEvent.setup();
    render(
      <CollapsibleSection title="Launch defaults" defaultCollapsed>
        <p>content</p>
      </CollapsibleSection>,
    );
    await user.click(screen.getByRole("button", { name: "Launch defaults" }));
    const panel = screen.getByText("content").parentElement;
    expect(panel).not.toHaveClass("hidden");

    // Re-collapsing hides rather than unmounts, so in-progress state (e.g. a
    // half-typed form) and any already-fetched data survive.
    await user.click(screen.getByRole("button", { name: "Launch defaults" }));
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(panel).toHaveClass("hidden");

    await user.click(screen.getByRole("button", { name: "Launch defaults" }));
    expect(panel).not.toHaveClass("hidden");
  });

  it("omits aria-controls until the panel exists, then points at it once expanded", async () => {
    const user = userEvent.setup();
    render(
      <CollapsibleSection title="Launch defaults" defaultCollapsed>
        <p>content</p>
      </CollapsibleSection>,
    );
    const button = screen.getByRole("button", { name: "Launch defaults" });
    expect(button).not.toHaveAttribute("aria-controls");

    await user.click(button);
    const panelId = screen.getByText("content").parentElement?.id;
    expect(panelId).toBeTruthy();
    expect(button).toHaveAttribute("aria-controls", panelId);

    // Re-collapsing keeps the panel mounted, so the reference stays valid.
    await user.click(button);
    expect(button).toHaveAttribute("aria-controls", panelId);
  });

  it("shows the summary only while collapsed", async () => {
    const user = userEvent.setup();
    render(
      <CollapsibleSection title="Environment variables" defaultCollapsed summary="3 variables">
        <p>content</p>
      </CollapsibleSection>,
    );
    expect(screen.getByText("3 variables")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Environment variables/ }));
    expect(screen.queryByText("3 variables")).not.toBeInTheDocument();
  });
});
