import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusDot } from "./StatusDot";

describe("StatusDot", () => {
  it("has aria-label matching status", () => {
    const { rerender } = render(<StatusDot status="working" />);
    expect(screen.getByRole("img", { name: "working" })).toBeInTheDocument();

    rerender(<StatusDot status="idle" />);
    expect(screen.getByRole("img", { name: "idle" })).toBeInTheDocument();

    rerender(<StatusDot status="exited" />);
    expect(screen.getByRole("img", { name: "exited" })).toBeInTheDocument();
  });

  it("applies pulse-running class for working status", () => {
    render(<StatusDot status="working" />);
    const el = screen.getByRole("img", { name: "working" });
    expect(el.className).toContain("pulse-running");
  });

  it("exposes data-status matching the status prop", () => {
    render(<StatusDot status="idle" />);
    const el = screen.getByRole("img", { name: "idle" }) as HTMLElement;
    expect(el.dataset.status).toBe("idle");
  });

  it("exposes data-status for exited status", () => {
    render(<StatusDot status="exited" />);
    const el = screen.getByRole("img", { name: "exited" }) as HTMLElement;
    expect(el.dataset.status).toBe("exited");
  });

  it("exited renders at the same size as the other statuses", () => {
    render(<StatusDot status="exited" />);
    const el = screen.getByRole("img", { name: "exited" });
    expect(el.className).toContain("size-1.5");
    expect(el.className).not.toContain("size-1 ");
  });

  it("sets inline style for working status", () => {
    render(<StatusDot status="working" />);
    const el = screen.getByRole("img", { name: "working" }) as HTMLElement;
    expect(el.style.backgroundColor).toBeTruthy();
  });

  it("has no inline style for idle or exited", () => {
    const { rerender } = render(<StatusDot status="idle" />);
    let el = screen.getByRole("img", { name: "idle" }) as HTMLElement;
    expect(el.style.backgroundColor).toBe("");

    rerender(<StatusDot status="exited" />);
    el = screen.getByRole("img", { name: "exited" }) as HTMLElement;
    expect(el.style.backgroundColor).toBe("");
  });

  it("reads as 'Needs you' for blocked status", () => {
    render(<StatusDot status="blocked" />);
    expect(screen.getByRole("img", { name: "Needs you" })).toBeInTheDocument();
  });

  it("does not pulse for blocked status — a steady halo distinguishes it from working", () => {
    render(<StatusDot status="blocked" />);
    const el = screen.getByRole("img", { name: "Needs you" });
    expect(el.className).not.toContain("pulse-running");
  });

  it("uses signal amber for blocked status", () => {
    render(<StatusDot status="blocked" />);
    const el = screen.getByRole("img", { name: "Needs you" }) as HTMLElement;
    expect(el.style.backgroundColor).toContain("signal-amber");
    expect(el.style.boxShadow).not.toContain("primary");
  });

  it("renders a non-zero exit as destructive red", () => {
    render(<StatusDot status="exited" exitCode={1} />);
    const el = screen.getByRole("img", { name: "exited" }) as HTMLElement;
    expect(el.className).toContain("bg-destructive");
    expect(el.dataset.cleanExit).toBeUndefined();
    expect(el.dataset.unknownExit).toBeUndefined();
  });

  it("renders a code-0 exit as a neutral grey ring, not red", () => {
    render(<StatusDot status="exited" exitCode={0} />);
    const el = screen.getByRole("img", { name: "exited" }) as HTMLElement;
    expect(el.className).not.toContain("bg-destructive");
    expect(el.className).toContain("border-subtle-foreground");
    expect(el.dataset.cleanExit).toBe("true");
  });

  it("renders an unknown exit code as a dashed neutral ring, distinct from clean and failed", () => {
    render(<StatusDot status="exited" />);
    const el = screen.getByRole("img", { name: "exited" }) as HTMLElement;
    expect(el.className).not.toContain("bg-destructive");
    expect(el.className).toContain("border-dashed");
    expect(el.dataset.unknownExit).toBe("true");
    expect(el.dataset.cleanExit).toBeUndefined();
  });

  it("renders a muted tone dot for neutral indicators", () => {
    render(<StatusDot tone="muted" label="Fallback renderer" />);
    const el = screen.getByRole("img", { name: "Fallback renderer" }) as HTMLElement;
    expect(el.style.backgroundColor).toContain("subtle-foreground");
  });

  it("exposes data-status for done status", () => {
    render(<StatusDot status="done" />);
    const el = screen.getByRole("img", { name: "done" }) as HTMLElement;
    expect(el.dataset.status).toBe("done");
  });

  it("merges a caller-supplied className without dropping status classes", () => {
    render(<StatusDot status="done" className="mt-1.5" />);
    const el = screen.getByRole("img", { name: "done" }) as HTMLElement;
    expect(el.className).toContain("mt-1.5");
    expect(el.dataset.status).toBe("done");
  });

  it("blocked has a distinct ring shape from working, not just a different hue", () => {
    render(<StatusDot status="working" />);
    const working = screen.getByRole("img", { name: "working" }) as HTMLElement;

    render(<StatusDot status="blocked" />);
    const blocked = screen.getByRole("img", { name: "Needs you" }) as HTMLElement;

    expect(blocked.style.boxShadow).toContain("0 0 0 2px");
    expect(working.style.boxShadow).not.toContain("0 0 0 2px");
    expect(blocked).toHaveClass("rotate-45");
    expect(working).toHaveClass("rounded-full");
  });

  it("defaults to the sm size", () => {
    render(<StatusDot status="done" />);
    const el = screen.getByRole("img", { name: "done" });
    expect(el.className).toContain("size-1.5");
  });

  it("renders the md size when requested", () => {
    render(<StatusDot status="done" size="md" />);
    const el = screen.getByRole("img", { name: "done" });
    expect(el.className).toContain("size-2");
    expect(el.className).not.toContain("size-1.5");
  });

  it("renders a tone dot with the matching color, tone attribute, and no status classes", () => {
    render(<StatusDot tone="amber" />);
    const el = screen.getByRole("img", { name: "amber" }) as HTMLElement;
    expect(el.style.backgroundColor).toContain("signal-amber");
    expect(el.dataset.tone).toBe("amber");
    expect(el.dataset.status).toBeUndefined();
    expect(el.className).not.toContain("pulse-running");
  });

  it("renders a danger tone dot in the destructive colour", () => {
    render(<StatusDot tone="danger" label="Unreachable" />);
    const el = screen.getByRole("img", { name: "Unreachable" }) as HTMLElement;
    expect(el.style.backgroundColor).toContain("destructive");
    expect(el.dataset.tone).toBe("danger");
  });

  it("animates a tone dot only when asked to", () => {
    const { rerender } = render(<StatusDot tone="pulse" />);
    let el = screen.getByRole("img", { name: "pulse" });
    expect(el.className).not.toContain("pulse-running");

    rerender(<StatusDot tone="pulse" animate />);
    el = screen.getByRole("img", { name: "pulse" });
    expect(el.className).toContain("pulse-running");
  });

  it("respects size on a tone dot", () => {
    render(<StatusDot tone="primary" size="md" />);
    const el = screen.getByRole("img", { name: "primary" });
    expect(el.className).toContain("size-2");
  });

  it("exposes role=img so the aria-label is a valid accessible name", () => {
    render(<StatusDot status="done" />);
    const el = screen.getByRole("img", { name: "done" });
    expect(el.getAttribute("role")).toBe("img");
  });

  it("uses a caller-supplied label instead of the raw status for the accessible name", () => {
    render(<StatusDot status="done" label="Unread messages" />);
    expect(screen.getByRole("img", { name: "Unread messages" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "done" })).not.toBeInTheDocument();
  });

  it("sets a title matching a caller-supplied label", () => {
    render(<StatusDot status="done" label="Unread messages" />);
    const el = screen.getByRole("img", { name: "Unread messages" });
    expect(el.getAttribute("title")).toBe("Unread messages");
  });

  it("uses a caller-supplied label for a tone dot's accessible name too", () => {
    render(<StatusDot tone="amber" label="Dev server notice" />);
    expect(screen.getByRole("img", { name: "Dev server notice" })).toBeInTheDocument();
  });
});
