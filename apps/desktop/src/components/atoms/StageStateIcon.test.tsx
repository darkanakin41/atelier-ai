import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StageStateIcon } from "./StageStateIcon";

describe("StageStateIcon", () => {
  it("gives each state its own name and shape", () => {
    render(
      <>
        <StageStateIcon state="staged" />
        <StageStateIcon state="partly-staged" />
        <StageStateIcon state="unstaged" />
      </>,
    );
    const shapes = ["Staged", "Partly staged", "Not staged"].map((name) => screen.getByRole("img", { name }).innerHTML);
    expect(new Set(shapes).size).toBe(3);
  });
});
