import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { LineNumberGutter } from "./LineNumberGutter";

describe("LineNumberGutter", () => {
  it("renders both columns when both line numbers are given", () => {
    const { container } = render(<LineNumberGutter oldLineno={2} newLineno={5} />);
    const spans = container.querySelectorAll("span > span");
    expect(spans).toHaveLength(2);
    expect(spans[0]).toHaveTextContent("2");
    expect(spans[1]).toHaveTextContent("5");
  });

  it("renders a blank column for a null line number that is still present", () => {
    const { container } = render(<LineNumberGutter oldLineno={2} newLineno={null} />);
    const spans = container.querySelectorAll("span > span");
    expect(spans).toHaveLength(2);
    expect(spans[1]).toHaveTextContent("");
  });

  it("omits a column entirely when its prop is not passed", () => {
    const { container } = render(<LineNumberGutter oldLineno={7} />);
    const spans = container.querySelectorAll("span > span");
    expect(spans).toHaveLength(1);
    expect(spans[0]).toHaveTextContent("7");
  });

  it("renders no columns when neither prop is passed", () => {
    const { container } = render(<LineNumberGutter />);
    expect(container.querySelectorAll("span > span")).toHaveLength(0);
  });
});
