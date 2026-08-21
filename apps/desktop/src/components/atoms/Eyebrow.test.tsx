import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { Eyebrow } from "./Eyebrow";
import { Label } from "@/components/ui/label";

describe("Eyebrow", () => {
  it("renders the sm recipe by default", () => {
    render(<Eyebrow>Label</Eyebrow>);
    const el = screen.getByText("Label");
    expect(el.tagName).toBe("SPAN");
    expect(el.className).toContain("text-[9px]");
    expect(el.className).toContain("tracking-[0.15em]");
    expect(el.className).toContain("uppercase");
    expect(el.className).toContain("font-mono");
  });

  it("renders the md recipe when size='md'", () => {
    render(<Eyebrow size="md">Label</Eyebrow>);
    const el = screen.getByText("Label");
    expect(el.className).toContain("text-[10px]");
    expect(el.className).toContain("tracking-[0.12em]");
  });

  it("merges extra className without dropping the base recipe", () => {
    render(<Eyebrow className="text-signal-amber">Label</Eyebrow>);
    const el = screen.getByText("Label");
    expect(el.className).toContain("text-signal-amber");
    expect(el.className).toContain("font-mono");
    expect(el.className).toContain("text-[9px]");
  });

  it("forwards arbitrary span props", () => {
    render(<Eyebrow title="hint">Label</Eyebrow>);
    expect(screen.getByText("Label").getAttribute("title")).toBe("hint");
  });

  it("renders as a different element via the as prop", () => {
    render(<Eyebrow as="p">Label</Eyebrow>);
    expect(screen.getByText("Label").tagName).toBe("P");
  });

  it("renders as a custom component and forwards its props", () => {
    render(
      <Eyebrow as={Label} htmlFor="some-field">
        Field label
      </Eyebrow>,
    );
    const el = screen.getByText("Field label");
    expect(el.tagName).toBe("LABEL");
    expect(el.getAttribute("for")).toBe("some-field");
    expect(el.className).toContain("text-[9px]");
  });

  it.each([
    ["field", "text-muted-foreground"],
    ["section", "text-subtle-foreground"],
    ["console", "font-medium"],
  ] as const)("applies the %s tone recipe", (tone, expectedClass) => {
    render(<Eyebrow tone={tone}>Label</Eyebrow>);
    expect(screen.getByText("Label").className).toContain(expectedClass);
  });
});
