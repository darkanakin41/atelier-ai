import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { Kbd } from "./Kbd";

describe("Kbd", () => {
  it("renders a neutral keycap with a 24px minimum target", () => {
    render(<Kbd>Ctrl</Kbd>);
    const el = screen.getByText("Ctrl");
    expect(el.tagName).toBe("KBD");
    expect(el).toHaveClass("min-h-6", "min-w-6", "font-mono", "text-xs", "text-foreground");
    expect(el).not.toHaveStyle({ color: "var(--primary)" });
  });

  it("renders children", () => {
    render(<Kbd>⌘</Kbd>);
    expect(screen.getByText("⌘")).toBeInTheDocument();
  });
});
