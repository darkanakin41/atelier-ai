import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MachineRateLimitBadge } from "./MachineRateLimitBadge";
import type { RateLimitStatus, RateLimitWindow } from "@/lib/rateLimits";

const available = (fiveHour: RateLimitWindow): RateLimitStatus => ({
  status: "available",
  fiveHour,
  sevenDay: null,
});

describe("MachineRateLimitBadge", () => {
  it("renders nothing when status is null", () => {
    const { container } = render(<MachineRateLimitBadge label="This machine" status={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the status is unavailable", () => {
    const { container } = render(
      <MachineRateLimitBadge label="This machine" status={{ status: "unavailable", reason: "no token" }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when available but no window has a usable percent", () => {
    const { container } = render(
      <MachineRateLimitBadge label="This machine" status={available({ percent: null, resetsAt: null })} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the percent and a reset string when a usable window has a reset time", () => {
    render(
      <MachineRateLimitBadge
        label="This machine"
        status={available({ percent: 42, resetsAt: "2026-07-23T18:00:00Z" })}
      />,
    );
    const badge = screen.getByTitle(/This machine: 42%/);
    expect(badge).toHaveTextContent("This machine: 42%");
    expect(badge).toHaveTextContent(/resets/);
    expect(badge.getAttribute("title")).toContain("resets");
  });

  it("applies the approaching (amber) styling at/above the 70% threshold", () => {
    render(<MachineRateLimitBadge label="This machine" status={available({ percent: 70, resetsAt: null })} />);
    const badge = screen.getByTitle(/This machine: 70%/);
    expect(badge.className).toContain("text-signal-amber");
  });

  it("does not apply the warning styling below the approaching threshold", () => {
    render(<MachineRateLimitBadge label="This machine" status={available({ percent: 69, resetsAt: null })} />);
    const badge = screen.getByTitle(/This machine: 69%/);
    expect(badge.className).not.toContain("text-signal-amber");
    expect(badge.className).toContain("text-subtle-foreground");
  });

  it("applies the exhausted (danger) styling at/above 95%", () => {
    render(<MachineRateLimitBadge label="This machine" status={available({ percent: 96, resetsAt: null })} />);
    const badge = screen.getByTitle(/This machine: 96%/);
    expect(badge.className).toContain("text-destructive");
  });
});
