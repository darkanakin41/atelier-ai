import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FormRow, formRowLabelId } from "./FormRow";

describe("FormRow", () => {
  it("renders the label text and children", () => {
    const { container } = render(
      <FormRow label="Folder" htmlFor="folder">
        <input id="folder" />
      </FormRow>,
    );
    expect(screen.getByText("Folder")).toBeInTheDocument();
    expect(container.querySelector("input#folder")).toBeInTheDocument();
  });

  it("associates the label with the control via htmlFor/id", () => {
    const { container } = render(
      <FormRow label="Folder" htmlFor="folder">
        <input id="folder" />
      </FormRow>,
    );
    expect(container.querySelector("label")?.getAttribute("for")).toBe("folder");
  });

  it("renders a sans sentence-case label, not the uppercase mono Eyebrow voice", () => {
    const { container } = render(
      <FormRow label="Folder" htmlFor="folder">
        <input id="folder" />
      </FormRow>,
    );
    const label = container.querySelector("label")!;
    expect(label).toHaveClass("font-sans", "text-sm", "font-medium");
    expect(label).not.toHaveClass("font-mono", "uppercase");
  });

  it("gives the label a stable id derived from htmlFor, for group aria-labelledby use", () => {
    const { container } = render(
      <FormRow label="Folder" htmlFor="folder">
        <input id="folder" />
      </FormRow>,
    );
    expect(container.querySelector("label")?.id).toBe(formRowLabelId("folder"));
  });

  it("renders a plain heading (not a dangling <label for>) when groupLabel is set", () => {
    const { container } = render(
      <FormRow label="Agent" htmlFor="agent" groupLabel>
        <div role="radiogroup" aria-labelledby={formRowLabelId("agent")} />
      </FormRow>,
    );
    expect(container.querySelector("label")).not.toBeInTheDocument();
    const heading = container.querySelector("span");
    expect(heading?.id).toBe(formRowLabelId("agent"));
    expect(heading).not.toHaveAttribute("for");
  });

  it("does not render helper text when helper is omitted", () => {
    render(
      <FormRow label="Folder" htmlFor="folder">
        <input id="folder" />
      </FormRow>,
    );
    expect(screen.queryByRole("paragraph")).not.toBeInTheDocument();
  });

  it("renders helper text under the control when helper is set", () => {
    render(
      <FormRow label="Folder" htmlFor="folder" helper="Used to locate the project.">
        <input id="folder" />
      </FormRow>,
    );
    expect(screen.getByText("Used to locate the project.")).toBeInTheDocument();
  });
});
