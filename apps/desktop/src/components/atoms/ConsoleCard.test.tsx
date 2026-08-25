import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ConsoleCard } from "./ConsoleCard";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";

describe("ConsoleCard", () => {
  it("renders a div by default with the card wrapper classes and children", () => {
    render(<ConsoleCard>content</ConsoleCard>);
    const el = screen.getByText("content");
    expect(el.tagName).toBe("DIV");
    expect(el.className).toContain("overflow-hidden");
    expect(el.className).toContain("rounded-md");
    expect(el.className).toContain("border-border");
    expect(el.className).toContain("bg-surface-1");
  });

  it("renders as a section when as='section' and merges extra classes", () => {
    render(
      <ConsoleCard as="section" className="mt-3" data-testid="card">
        x
      </ConsoleCard>,
    );
    const el = screen.getByTestId("card");
    expect(el.tagName).toBe("SECTION");
    expect(el.className).toContain("mt-3");
    expect(el.className).toContain("bg-surface-1");
  });
});

describe("CONSOLE_ROW_DIVIDER", () => {
  it("expresses the divided-row idiom", () => {
    expect(CONSOLE_ROW_DIVIDER).toBe("border-t border-border/60 first:border-t-0");
  });
});
