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

  it("applies muted class for idle status", () => {
    render(<StatusDot status="idle" />);
    const el = screen.getByRole("generic", { name: "idle" });
    expect(el.className).toContain("bg-muted-foreground");
  });

  it("applies destructive class for exited status", () => {
    render(<StatusDot status="exited" />);
    const el = screen.getByRole("generic", { name: "exited" });
    expect(el.className).toContain("bg-destructive");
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

  it("sets amber inline style for blocked status", () => {
    render(<StatusDot status="blocked" />);
    const el = screen.getByRole("generic", { name: "blocked" }) as HTMLElement;
    expect(el.style.backgroundColor).toBeTruthy();
  });

  it("applies sky-400 class for done status", () => {
    render(<StatusDot status="done" />);
    const el = screen.getByRole("generic", { name: "done" });
    expect(el.className).toContain("bg-sky-400");
  });
});
