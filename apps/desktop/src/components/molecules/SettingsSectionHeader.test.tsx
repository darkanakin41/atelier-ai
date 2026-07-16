import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SettingsSectionHeader } from "./SettingsSectionHeader";

describe("SettingsSectionHeader", () => {
  it("renders the title", () => {
    render(<SettingsSectionHeader title="Appearance" scope="machine" />);
    expect(screen.getByText("Appearance")).toBeInTheDocument();
  });

  it("renders the 'This machine' scope label", () => {
    render(<SettingsSectionHeader title="Appearance" scope="machine" />);
    expect(screen.getByText("This machine")).toBeInTheDocument();
  });

  it("renders the 'Synced' scope label", () => {
    render(<SettingsSectionHeader title="Workspace Defaults" scope="synced" />);
    expect(screen.getByText("Synced")).toBeInTheDocument();
  });

  it("renders the 'Connection' scope label", () => {
    render(<SettingsSectionHeader title="Backend" scope="connection" />);
    expect(screen.getByText("Connection")).toBeInTheDocument();
  });
});
