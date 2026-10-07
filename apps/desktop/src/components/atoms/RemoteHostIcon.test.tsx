import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { RemoteHostIcon } from "./RemoteHostIcon";

describe("RemoteHostIcon", () => {
  it("renders the server icon", () => {
    const { container } = renderWithTooltip(<RemoteHostIcon host="prod" />);
    expect(container.querySelector(".lucide-server")).toBeInTheDocument();
  });

  it("shows the host as tooltip content on hover", async () => {
    const { container } = renderWithTooltip(<RemoteHostIcon host="prod" />);
    await userEvent.hover(container.querySelector(".lucide-server")!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("prod");
  });

  // It sits inside row buttons, so it names the host for assistive tech
  // instead of being a tab stop of its own.
  it("is not focusable and names the host on the icon", () => {
    const { container } = renderWithTooltip(<RemoteHostIcon host="prod" />);
    expect(container.querySelector("[tabindex]")).toBeNull();
    expect(screen.getByRole("img", { name: "prod" })).toBeInTheDocument();
  });

  it("stays silent when decorative, for callers that already show the host as text", () => {
    renderWithTooltip(<RemoteHostIcon host="prod" decorative />);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("applies a custom className to the icon", () => {
    const { container } = renderWithTooltip(<RemoteHostIcon host="prod" className="custom-class" />);
    expect(container.querySelector(".custom-class")).toBeInTheDocument();
  });
});
