import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { QuotaMeter } from "./QuotaMeter";

describe("QuotaMeter", () => {
  it("exposes percent via aria-valuenow", () => {
    render(<QuotaMeter percent={42} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "42");
  });

  it("clamps below 0", () => {
    render(<QuotaMeter percent={-5} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });

  it("clamps above 100", () => {
    render(<QuotaMeter percent={150} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  });

  it("colors the fill green below 70", () => {
    render(<QuotaMeter percent={50} />);
    expect(screen.getByRole("progressbar").firstElementChild).toHaveStyle({ backgroundColor: "var(--pulse)" });
  });

  it("colors the fill amber between 70 and 95", () => {
    render(<QuotaMeter percent={80} />);
    expect(screen.getByRole("progressbar").firstElementChild).toHaveStyle({ backgroundColor: "var(--signal-amber)" });
  });

  it("colors the fill red at 95 and above", () => {
    render(<QuotaMeter percent={97} />);
    expect(screen.getByRole("progressbar").firstElementChild).toHaveStyle({ backgroundColor: "var(--primary)" });
  });
});
