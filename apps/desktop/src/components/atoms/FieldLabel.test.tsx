import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { FieldLabel } from "./FieldLabel";

describe("FieldLabel", () => {
  it("renders a label with the sans sentence-case recipe by default", () => {
    render(<FieldLabel htmlFor="folder">Folder</FieldLabel>);
    const el = screen.getByText("Folder");
    expect(el.tagName).toBe("LABEL");
    expect(el.getAttribute("for")).toBe("folder");
    expect(el).toHaveClass("font-sans", "text-sm", "font-medium", "text-foreground");
    expect(el).not.toHaveClass("font-mono", "uppercase");
  });

  it("renders as a different element via the as prop", () => {
    render(<FieldLabel as="span">Group</FieldLabel>);
    expect(screen.getByText("Group").tagName).toBe("SPAN");
  });

  it("merges a passed className without dropping the base recipe", () => {
    render(<FieldLabel className="text-subtle-foreground">Dimmed</FieldLabel>);
    const el = screen.getByText("Dimmed");
    expect(el).toHaveClass("font-sans", "text-sm", "font-medium", "text-subtle-foreground");
  });
});
