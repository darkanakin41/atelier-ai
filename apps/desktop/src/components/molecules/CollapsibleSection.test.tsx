import { describe, expect, it, vi } from "vitest";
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

  it("in controlled mode, reflects the collapsed prop instead of managing its own state", () => {
    render(
      <CollapsibleSection title="Sync" collapsed={false} onCollapsedChange={() => {}}>
        <p>content</p>
      </CollapsibleSection>,
    );
    expect(screen.getByRole("button", { name: "Sync" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  it("in controlled mode, calls onCollapsedChange instead of toggling internal state on click", async () => {
    const user = userEvent.setup();
    const onCollapsedChange = vi.fn();
    render(
      <CollapsibleSection title="Sync" collapsed={true} onCollapsedChange={onCollapsedChange}>
        <p>content</p>
      </CollapsibleSection>,
    );
    await user.click(screen.getByRole("button", { name: "Sync" }));
    expect(onCollapsedChange).toHaveBeenCalledWith(false);
    // The parent owns the state — until it re-renders with a new `collapsed`
    // prop, the section stays visually collapsed rather than flipping itself.
    expect(screen.getByRole("button", { name: "Sync" })).toHaveAttribute("aria-expanded", "false");
  });

  it("in controlled mode, re-renders reflect a new collapsed prop from the parent", () => {
    const { rerender } = render(
      <CollapsibleSection title="Sync" collapsed={true} onCollapsedChange={() => {}}>
        <p>content</p>
      </CollapsibleSection>,
    );
    expect(screen.getByRole("button", { name: "Sync" })).toHaveAttribute("aria-expanded", "false");

    rerender(
      <CollapsibleSection title="Sync" collapsed={false} onCollapsedChange={() => {}}>
        <p>content</p>
      </CollapsibleSection>,
    );
    expect(screen.getByRole("button", { name: "Sync" })).toHaveAttribute("aria-expanded", "true");
  });

  it("in controlled mode, mounts the body when expanded externally (not via a click)", () => {
    const { rerender } = render(
      <CollapsibleSection title="Sync" collapsed={true} onCollapsedChange={() => {}}>
        <p>content</p>
      </CollapsibleSection>,
    );
    // Never clicked, so the click-latched `everExpanded` alone would stay
    // false — the body must still mount because `collapsed` itself flipped.
    expect(screen.queryByText("content")).not.toBeInTheDocument();

    rerender(
      <CollapsibleSection title="Sync" collapsed={false} onCollapsedChange={() => {}}>
        <p>content</p>
      </CollapsibleSection>,
    );
    const button = screen.getByRole("button", { name: "Sync" });
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-controls", screen.getByText("content").parentElement?.id);
  });
});
