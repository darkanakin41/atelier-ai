import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { MachineIndicator } from "./MachineIndicator";

describe("MachineIndicator", () => {
  it("names the remote host", () => {
    renderWithTooltip(<MachineIndicator host="prod" />);
    expect(screen.getByRole("img", { name: "prod" })).toBeInTheDocument();
  });

  it("names the local machine", () => {
    renderWithTooltip(<MachineIndicator />);
    expect(screen.getByRole("img", { name: "This machine" })).toBeInTheDocument();
  });

  it.each([["prod"], [undefined]])("stays silent when decorative (host %s)", (host) => {
    const { container } = renderWithTooltip(<MachineIndicator host={host} decorative />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
