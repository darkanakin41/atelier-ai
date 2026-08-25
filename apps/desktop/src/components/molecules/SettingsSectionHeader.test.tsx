import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SettingsSectionHeader } from "./SettingsSectionHeader";

describe("SettingsSectionHeader", () => {
  it("renders the title", () => {
    render(<SettingsSectionHeader title="Appearance" scope="machine" />);
    expect(screen.getByText("Appearance")).toBeInTheDocument();
  });

  it("renders the title as an h2", () => {
    render(<SettingsSectionHeader title="Appearance" scope="machine" />);
    expect(screen.getByRole("heading", { level: 2, name: "Appearance" })).toBeInTheDocument();
  });

  it("renders the 'This machine' scope label", () => {
    render(<SettingsSectionHeader title="Appearance" scope="machine" />);
    expect(screen.getByText("This machine")).toBeInTheDocument();
  });

  it("renders the 'All workspaces' scope label", () => {
    render(<SettingsSectionHeader title="Workspace Defaults" scope="synced" />);
    expect(screen.getByText("All workspaces")).toBeInTheDocument();
  });

  it("keeps the machine scope's original text color, overriding the shared muted tone", () => {
    render(<SettingsSectionHeader title="Appearance" scope="machine" />);
    expect(screen.getByText("This machine")).toHaveClass("text-muted-foreground");
  });
});
