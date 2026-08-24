import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { TruncatedText } from "./TruncatedText";

describe("TruncatedText", () => {
  it("renders the value as text and as the title attribute", () => {
    render(<TruncatedText value="/very/long/workspace/path" />);
    const el = screen.getByText("/very/long/workspace/path");
    expect(el).toHaveAttribute("title", "/very/long/workspace/path");
  });

  it("applies the truncate class alongside a custom className", () => {
    render(<TruncatedText value="foo" className="font-mono text-xs" />);
    const el = screen.getByText("foo");
    expect(el).toHaveClass("truncate", "font-mono", "text-xs");
  });

  it("renders a span", () => {
    render(<TruncatedText value="foo" />);
    expect(screen.getByText("foo").tagName).toBe("SPAN");
  });

  it("forwards extra span props such as role", () => {
    render(<TruncatedText value="Something broke" role="alert" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Something broke");
  });
});
