import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SkillBadge } from "./SkillBadge";

describe("SkillBadge", () => {
  it.each([
    ["available", "Available"],
    ["installed", "Installed"],
    ["update", "Update"],
    ["local", "Local"],
  ] as const)("renders the %s label", (badge, label) => {
    render(<SkillBadge badge={badge} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("renders the update badge with the info tone, not warning", () => {
    render(<SkillBadge badge="update" />);
    const el = screen.getByText("Update");
    expect(el.className).toContain("text-sky");
    expect(el.className).not.toContain("text-signal-amber");
  });
});
