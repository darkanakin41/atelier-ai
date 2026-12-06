import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Chip } from "./Chip";

describe("Chip", () => {
  it("renders its children", () => {
    render(<Chip>Label</Chip>);
    expect(screen.getByText("Label")).toBeInTheDocument();
  });

  it("defaults to a neutral outline pill", () => {
    render(<Chip>Label</Chip>);
    expect(screen.getByText("Label")).toHaveClass("rounded-full", "border", "text-muted-foreground");
  });

  it("applies square shape geometry instead of pill padding", () => {
    render(<Chip shape="square">Label</Chip>);
    expect(screen.getByText("Label")).toHaveClass("size-6", "rounded-sm", "border");
    expect(screen.getByText("Label")).not.toHaveClass("rounded-full");
  });

  it("gives boxed chips the 24px target minimum", () => {
    render(<Chip>Label</Chip>);
    expect(screen.getByText("Label")).toHaveClass("min-h-6");
  });

  it("leaves the inline text variant on its sentence line", () => {
    render(<Chip variant="text">Label</Chip>);
    expect(screen.getByText("Label")).not.toHaveClass("min-h-6");
  });

  it("leaves the inline text variant on its sentence line", () => {
    render(<Chip variant="text">Label</Chip>);
    expect(screen.getByText("Label")).not.toHaveClass("min-h-6");
  });

  it("still gives a square outline chip a border color, not just a border width", () => {
    render(
      <Chip shape="square" tone="info">
        Label
      </Chip>,
    );
    expect(screen.getByText("Label")).toHaveClass("border", "border-sky/30");
  });

  it.each([
    ["neutral", "ghost", "text-muted-foreground"],
    ["muted", "outline", "border-faint-foreground"],
    ["success", "outline", "text-pulse"],
    ["warning", "outline", "text-signal-amber"],
    ["warning", "filled", "bg-signal-amber-glow"],
    ["warning", "text", "text-signal-amber"],
    ["danger", "outline", "text-destructive"],
    ["danger", "filled", "bg-destructive/15"],
    ["danger", "text", "text-destructive"],
    ["info", "outline", "text-sky"],
    ["muted", "text", "text-subtle-foreground"],
  ] as const)("applies %s/%s tone classes", (tone, variant, expectedClass) => {
    render(
      <Chip tone={tone} variant={variant}>
        Label
      </Chip>,
    );
    expect(screen.getByText("Label")).toHaveClass(expectedClass);
  });

  it("does not add a border color to a non-outline variant", () => {
    render(
      <Chip tone="success" variant="text">
        Label
      </Chip>,
    );
    expect(screen.getByText("Label")).not.toHaveClass("border-pulse/30");
  });

  it("does not add tone classes for a custom tone, leaving color to inline style", () => {
    render(
      <Chip tone="custom" variant="filled" style={{ color: "red" }}>
        Label
      </Chip>,
    );
    expect(screen.getByText("Label")).toHaveStyle({ color: "rgb(255, 0, 0)" });
    expect(screen.getByText("Label")).not.toHaveClass("text-muted-foreground");
  });

  it("merges a passed className", () => {
    render(<Chip className="custom-class">Label</Chip>);
    expect(screen.getByText("Label")).toHaveClass("custom-class");
  });

  it("sits on the text-xs floor", () => {
    render(<Chip>Label</Chip>);
    expect(screen.getByText("Label")).toHaveClass("text-xs");
  });
});
