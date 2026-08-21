import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { RemoteHostIcon } from "./RemoteHostIcon";

describe("RemoteHostIcon", () => {
  it("renders the server icon", () => {
    const { container } = renderWithTooltip(<RemoteHostIcon host="prod" />);
    expect(container.querySelector(".lucide-server")).toBeInTheDocument();
  });

  it("shows the host as tooltip content on keyboard focus", async () => {
    const { container } = renderWithTooltip(<RemoteHostIcon host="prod" />);
    const trigger = container.querySelector("span[tabindex]") as HTMLElement;
    trigger.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("prod");
  });

  it("applies a custom className to the icon", () => {
    const { container } = renderWithTooltip(<RemoteHostIcon host="prod" className="custom-class" />);
    expect(container.querySelector(".custom-class")).toBeInTheDocument();
  });
});
