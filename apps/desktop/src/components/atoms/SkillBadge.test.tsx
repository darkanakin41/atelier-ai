import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SkillBadge } from "./SkillBadge";

describe("SkillBadge", () => {
  it("renders the Local label", () => {
    render(<SkillBadge badge="local" />);
    expect(screen.getByText("Local")).toBeInTheDocument();
  });

  it("renders the Plugin label", () => {
    render(<SkillBadge badge="plugin" />);
    expect(screen.getByText("Plugin")).toBeInTheDocument();
  });
});
