import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusDot } from "./StatusDot";

describe("StatusDot", () => {
  it("has aria-label matching status", () => {
    const { rerender } = render(<StatusDot status="running" />);
    expect(screen.getByRole("generic", { name: "running" })).toBeInTheDocument();

    rerender(<StatusDot status="idle" />);
    expect(screen.getByRole("generic", { name: "idle" })).toBeInTheDocument();

    rerender(<StatusDot status="exited" />);
    expect(screen.getByRole("generic", { name: "exited" })).toBeInTheDocument();
  });

  it("applies pulse-running class for running status", () => {
    render(<StatusDot status="running" />);
    const el = screen.getByRole("generic", { name: "running" });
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

  it("sets inline style for running status", () => {
    render(<StatusDot status="running" />);
    const el = screen.getByRole("generic", { name: "running" }) as HTMLElement;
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

  it("has aria-label 'waiting' for waiting status", () => {
    render(<StatusDot status="waiting" />);
    expect(screen.getByRole("generic", { name: "waiting" })).toBeInTheDocument();
  });

  it("applies pulse-running class for waiting status", () => {
    render(<StatusDot status="waiting" />);
    const el = screen.getByRole("generic", { name: "waiting" });
    expect(el.className).toContain("pulse-running");
  });

  it("sets amber inline style for waiting status", () => {
    render(<StatusDot status="waiting" />);
    const el = screen.getByRole("generic", { name: "waiting" }) as HTMLElement;
    expect(el.style.backgroundColor).toBeTruthy();
  });
});
