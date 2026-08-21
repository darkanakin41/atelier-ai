import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusDot } from "./StatusDot";

describe("StatusDot", () => {
  it("has aria-label matching status", () => {
    const { rerender } = render(<StatusDot status="working" />);
    expect(screen.getByRole("generic", { name: "working" })).toBeInTheDocument();

    rerender(<StatusDot status="idle" />);
    expect(screen.getByRole("generic", { name: "idle" })).toBeInTheDocument();

    rerender(<StatusDot status="exited" />);
    expect(screen.getByRole("generic", { name: "exited" })).toBeInTheDocument();
  });

  it("applies pulse-running class for working status", () => {
    render(<StatusDot status="working" />);
    const el = screen.getByRole("generic", { name: "working" });
    expect(el.className).toContain("pulse-running");
  });

  it("applies the subtle foreground class for idle status", () => {
    render(<StatusDot status="idle" />);
    const el = screen.getByRole("generic", { name: "idle" });
    expect(el.className).toContain("bg-subtle-foreground");
  });

  it("applies destructive class for exited status", () => {
    render(<StatusDot status="exited" />);
    const el = screen.getByRole("generic", { name: "exited" });
    expect(el.className).toContain("bg-destructive");
  });

  it("exited renders at the same size as the other statuses", () => {
    render(<StatusDot status="exited" />);
    const el = screen.getByRole("generic", { name: "exited" });
    expect(el.className).toContain("size-1.5");
    expect(el.className).not.toContain("size-1 ");
  });

  it("sets inline style for working status", () => {
    render(<StatusDot status="working" />);
    const el = screen.getByRole("generic", { name: "working" }) as HTMLElement;
    expect(el.style.backgroundColor).toBeTruthy();
  });

  it("has no inline style for idle or exited", () => {
    const { rerender } = render(<StatusDot status="idle" />);
    let el = screen.getByRole("generic", { name: "idle" }) as HTMLElement;
    expect(el.style.backgroundColor).toBe("");

    rerender(<StatusDot status="exited" />);
    el = screen.getByRole("generic", { name: "exited" }) as HTMLElement;
    expect(el.style.backgroundColor).toBe("");
  });

  it("has aria-label 'blocked' for blocked status", () => {
    render(<StatusDot status="blocked" />);
    expect(screen.getByRole("generic", { name: "blocked" })).toBeInTheDocument();
  });

  it("applies pulse-running class for blocked status", () => {
    render(<StatusDot status="blocked" />);
    const el = screen.getByRole("generic", { name: "blocked" });
    expect(el.className).toContain("pulse-running");
  });

  it("sets the primary-accent inline style for blocked status", () => {
    render(<StatusDot status="blocked" />);
    const el = screen.getByRole("generic", { name: "blocked" }) as HTMLElement;
    expect(el.style.backgroundColor).toBeTruthy();
  });

  it("applies the sky class for done status", () => {
    render(<StatusDot status="done" />);
    const el = screen.getByRole("generic", { name: "done" });
    expect(el.className).toContain("bg-sky");
  });

  it("merges a caller-supplied className without dropping status classes", () => {
    render(<StatusDot status="done" className="mt-1.5" />);
    const el = screen.getByRole("generic", { name: "done" });
    expect(el.className).toContain("mt-1.5");
    expect(el.className).toContain("bg-sky");
  });

  it("blocked has a distinct ring shape from working, not just a different hue", () => {
    render(<StatusDot status="working" />);
    const working = screen.getByRole("generic", { name: "working" }) as HTMLElement;

    render(<StatusDot status="blocked" />);
    const blocked = screen.getByRole("generic", { name: "blocked" }) as HTMLElement;

    expect(blocked.style.boxShadow).toContain("0 0 0 2px");
    expect(working.style.boxShadow).not.toContain("0 0 0 2px");
  });

  it("defaults to the sm size", () => {
    render(<StatusDot status="done" />);
    const el = screen.getByRole("generic", { name: "done" });
    expect(el.className).toContain("size-1.5");
  });

  it("renders the md size when requested", () => {
    render(<StatusDot status="done" size="md" />);
    const el = screen.getByRole("generic", { name: "done" });
    expect(el.className).toContain("size-2");
    expect(el.className).not.toContain("size-1.5");
  });

  it("renders a tone dot with the matching color and no status classes", () => {
    render(<StatusDot tone="amber" />);
    const el = screen.getByRole("generic", { name: "amber" }) as HTMLElement;
    expect(el.style.backgroundColor).toContain("signal-amber");
    expect(el.className).not.toContain("pulse-running");
  });

  it("animates a tone dot only when asked to", () => {
    const { rerender } = render(<StatusDot tone="pulse" />);
    let el = screen.getByRole("generic", { name: "pulse" });
    expect(el.className).not.toContain("pulse-running");

    rerender(<StatusDot tone="pulse" animate />);
    el = screen.getByRole("generic", { name: "pulse" });
    expect(el.className).toContain("pulse-running");
  });

  it("respects size on a tone dot", () => {
    render(<StatusDot tone="primary" size="md" />);
    const el = screen.getByRole("generic", { name: "primary" });
    expect(el.className).toContain("size-2");
  });
});
