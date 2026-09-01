import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SessionStartingBadge } from "./SessionStartingBadge";

describe("SessionStartingBadge", () => {
  it("shows a connecting label for a remote session", () => {
    render(<SessionStartingBadge remote />);
    expect(screen.getByText("Connecting…")).toBeInTheDocument();
  });

  it("shows a starting label for a local session", () => {
    render(<SessionStartingBadge remote={false} />);
    expect(screen.getByText("Starting…")).toBeInTheDocument();
  });

  it("keeps the label out of the accessibility tree's hidden set, unlike the old aria-hidden overlay", () => {
    render(<SessionStartingBadge remote={false} />);
    expect(screen.getByText("Starting…").closest("[aria-hidden='true']")).toBeNull();
  });
});
