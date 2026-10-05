import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { InlineBanner, type InlineBannerTone } from "./InlineBanner";

describe("InlineBanner", () => {
  it.each<[InlineBannerTone, string]>([
    ["danger", "border-destructive/40"],
    ["info", "border-sky/30"],
    ["success", "border-pulse/40"],
    ["attention", "border-signal-amber/40"],
    ["neutral", "border-border/40"],
  ])("applies the %s tone's border/background classes", (tone, expectedBorderClass) => {
    const { container } = render(
      <InlineBanner tone={tone}>
        <span>content</span>
      </InlineBanner>,
    );
    expect(container.firstChild).toHaveClass(expectedBorderClass);
  });

  it("applies the base layout classes when no className is given", () => {
    const { container } = render(
      <InlineBanner tone="danger">
        <span>content</span>
      </InlineBanner>,
    );
    expect(container.firstChild).toHaveClass("flex", "shrink-0", "items-center", "gap-2", "border-b", "px-2", "py-1");
  });

  it("renders its children", () => {
    render(
      <InlineBanner tone="danger">
        <span>Something went wrong</span>
      </InlineBanner>,
    );
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
  });

  it("does not render a dismiss button when onDismiss is omitted", () => {
    render(
      <InlineBanner tone="info">
        <span>No dismiss here</span>
      </InlineBanner>,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders a dismiss button with a default label and calls onDismiss when clicked", () => {
    const onDismiss = vi.fn();
    render(
      <InlineBanner tone="success" onDismiss={onDismiss}>
        <span>Dev server detected</span>
      </InlineBanner>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("uses a custom dismissLabel when provided", () => {
    render(
      <InlineBanner tone="attention" onDismiss={vi.fn()} dismissLabel="Dismiss handoff note">
        <span>Note</span>
      </InlineBanner>,
    );
    expect(screen.getByRole("button", { name: "Dismiss handoff note" })).toBeInTheDocument();
  });

  it("forwards role and aria-labelledby onto the root element when given", () => {
    const { container } = render(
      <InlineBanner tone="attention" role="alert" aria-labelledby="some-label-id">
        <span id="some-label-id">Needs you</span>
      </InlineBanner>,
    );
    expect(container.firstChild).toHaveAttribute("role", "alert");
    expect(container.firstChild).toHaveAttribute("aria-labelledby", "some-label-id");
  });

  it("omits role and aria-labelledby when not given", () => {
    const { container } = render(
      <InlineBanner tone="attention">
        <span>content</span>
      </InlineBanner>,
    );
    expect(container.firstChild).not.toHaveAttribute("role");
    expect(container.firstChild).not.toHaveAttribute("aria-labelledby");
  });

  it("merges a custom className with the tone classes", () => {
    const { container } = render(
      <InlineBanner tone="attention" className="absolute top-7">
        <span>Needs you</span>
      </InlineBanner>,
    );
    expect(container.firstChild).toHaveClass("absolute", "top-7", "border-signal-amber/40");
  });
});
