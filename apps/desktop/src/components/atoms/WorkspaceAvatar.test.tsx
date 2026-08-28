import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkspaceAvatar } from "./WorkspaceAvatar";

describe("WorkspaceAvatar", () => {
  // The fill hue is generated from the name, so the white glyph's contrast varies
  // per workspace. At the previous 40% lightness it fell under 4.5:1 for 159 of
  // the 360 possible hues, worst 3.02 at yellow.
  const whiteOn = (r: number, g: number, b: number) => {
    const lin = (c: number) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05);
  };

  it("renders the fill at the lightness the contrast sweep below assumes", () => {
    const { container } = render(<WorkspaceAvatar name="test" />);
    const style = container.querySelector<HTMLElement>(".font-mono")!.getAttribute("style")!;
    const [r, g, b] = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(style)!.slice(1).map(Number);
    const [max, min] = [Math.max(r, g, b) / 255, Math.min(r, g, b) / 255];
    expect((max + min) / 2).toBeCloseTo(0.3, 2);
    expect(whiteOn(r, g, b)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the white glyph legible at every hue the name hash can produce", () => {
    // Sampling names would only test the hues those names happen to hash to; the
    // fill varies solely by hue, so sweep all 360 and pin the true worst case.
    const hsl = (h: number, s: number, l: number) => {
      const a = s * Math.min(l, 1 - l);
      const f = (n: number) => {
        const k = (n + h / 30) % 12;
        return Math.round((l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))) * 255);
      };
      return [f(0), f(8), f(4)] as const;
    };
    let worst = Infinity;
    let worstHue = -1;
    for (let h = 0; h < 360; h++) {
      const c = whiteOn(...hsl(h, 0.5, 0.3));
      if (c < worst) {
        worst = c;
        worstHue = h;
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

  it("shows a primary-accent pulsing dot when status=blocked", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="blocked" />);
    const dot = container.querySelector(".pulse-running") as HTMLElement | null;
    expect(dot).toBeInTheDocument();
    expect(dot!.style.backgroundColor).toContain("--primary");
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
