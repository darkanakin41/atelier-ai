import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkspaceAvatar } from "./WorkspaceAvatar";
import { contrast } from "@/lib/oklchContrast";

// The 12 hues quantizeHue can produce (#392) — see quantizeHue.test.ts for the
// exhaustive check that hueForName never returns anything outside this set.
const GENERATED_HUES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

describe("WorkspaceAvatar", () => {
  // The fill hue is generated from the name, so the white glyph's contrast
  // varies per workspace. OKLCH lightness is perceptually uniform across hue
  // (#392), so unlike the previous HSL fill this no longer swings by ~2x —
  // verified below by sweeping every hue the generator can actually produce.
  it("renders the fill as OKLCH at the lightness the contrast sweep below assumes", () => {
    const { container } = render(<WorkspaceAvatar name="test" />);
    const style = container.querySelector<HTMLElement>(".font-mono")!.getAttribute("style")!;
    expect(style).toMatch(/oklch\(0\.45 0\.11 \d+(?:deg)?\)/);
  });

  it("keeps the white glyph legible at every hue the name hash can produce", () => {
    let worst = Infinity;
    let worstHue = -1;
    for (const hue of GENERATED_HUES) {
      const c = contrast("oklch(1 0 0)", `oklch(0.45 0.11 ${hue})`);
      if (c < worst) {
        worst = c;
        worstHue = hue;
      }
    }
    expect(worst, `worst hue ${worstHue}`).toBeGreaterThanOrEqual(4.5);
  });

  it("renders the first letter of the name uppercased", () => {
    render(<WorkspaceAvatar name="atelier" />);
    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("uppercases the initial even when name starts lowercase", () => {
    render(<WorkspaceAvatar name="my-project" />);
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("falls back to ? when name is empty", () => {
    render(<WorkspaceAvatar name="" />);
    expect(screen.getByText("?")).toBeInTheDocument();
  });

  it("shows the working dot when status=working", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="working" />);
    const dot = container.querySelector(".pulse-running") as HTMLElement | null;
    expect(dot).toBeInTheDocument();
    expect(dot!.style.backgroundColor).toContain("--pulse");
  });

  it("does not show any dot by default (idle)", () => {
    const { container } = render(<WorkspaceAvatar name="test" />);
    expect(container.querySelector(".pulse-running")).not.toBeInTheDocument();
    expect(container.querySelector('[data-status="done"]')).not.toBeInTheDocument();
  });

  it("shows a steady signal-amber dot when status=blocked", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="blocked" />);
    const dot = container.querySelector('[data-status="blocked"]') as HTMLElement | null;
    expect(dot).toBeInTheDocument();
    expect(dot).not.toHaveClass("pulse-running");
    expect(dot!.style.backgroundColor).toContain("--signal-amber");
    expect(dot!.style.backgroundColor).not.toContain("--pulse");
  });

  it("shows only one dot regardless of status", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="blocked" />);
    const dots = container.querySelectorAll(".absolute.-bottom-0\\.5");
    expect(dots).toHaveLength(1);
  });

  it("shows the sky dot when status=done", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="done" />);
    expect(container.querySelector('[data-status="done"]')).toBeInTheDocument();
  });

  it("keeps the card-colored separator ring visible on every dot state", () => {
    for (const status of ["working", "blocked", "done"] as const) {
      const { container, unmount } = render(<WorkspaceAvatar name="test" status={status} />);
      const dot = container.querySelector(".absolute.-bottom-0\\.5") as HTMLElement;
      // Regression guard: StatusDot sets an inline boxShadow for these three
      // statuses, which would silently defeat a Tailwind `ring` (also a
      // box-shadow) — the separator must use `outline` instead so it survives.
      expect(dot.className).toContain("outline");
      unmount();
    }
  });

  it("applies sm size classes by default", () => {
    const { container } = render(<WorkspaceAvatar name="test" />);
    const avatar = container.querySelector(".size-5");
    expect(avatar).toBeInTheDocument();
  });

  it("applies md size classes when size=md", () => {
    const { container } = render(<WorkspaceAvatar name="test" size="md" />);
    const avatar = container.querySelector(".size-6");
    expect(avatar).toBeInTheDocument();
  });
});
