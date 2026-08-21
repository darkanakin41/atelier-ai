import { describe, it, expect } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("keeps text-micro alongside a text-color class instead of dropping it as a stray color utility", () => {
    expect(cn("text-micro", "text-muted-foreground")).toContain("text-micro");
    expect(cn("text-micro", "text-muted-foreground")).toContain("text-muted-foreground");
  });

  it("still resolves a font-size conflict between text-micro and another size, letting the last one win", () => {
    expect(cn("text-micro", "text-xs")).not.toContain("text-micro");
    expect(cn("text-micro", "text-xs")).toContain("text-xs");
    expect(cn("text-xs", "text-micro")).not.toContain("text-xs");
    expect(cn("text-xs", "text-micro")).toContain("text-micro");
  });

  it("merges non-conflicting classes without dropping text-micro", () => {
    expect(cn("text-micro", "uppercase")).toContain("text-micro");
    expect(cn("text-micro", "uppercase")).toContain("uppercase");
  });

  it("merges plain classes and drops conflicting Tailwind utilities as tailwind-merge normally would", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });
});
