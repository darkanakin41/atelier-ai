import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FormRow } from "./FormRow";

describe("FormRow", () => {
  it("renders the label text and children", () => {
    const { container } = render(
      <FormRow label="Folder">
        <input id="folder" />
      </FormRow>,
    );
    expect(screen.getByText("Folder")).toBeInTheDocument();
    expect(container.querySelector("input#folder")).toBeInTheDocument();
  });

  it("forwards htmlFor to the label's for attribute", () => {
    const { container } = render(
      <FormRow label="Folder" htmlFor="folder">
        <input id="folder" />
      </FormRow>,
    );
    expect(container.querySelector("label")?.getAttribute("for")).toBe("folder");
  });

  it("omits the for attribute when htmlFor is not provided", () => {
    const { container } = render(
      <FormRow label="Folder">
        <input />
      </FormRow>,
    );
    expect(container.querySelector("label")?.hasAttribute("for")).toBe(false);
  });
});
