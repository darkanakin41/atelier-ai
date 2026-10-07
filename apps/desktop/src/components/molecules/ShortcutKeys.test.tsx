import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { ShortcutKeys } from "./ShortcutKeys";

describe("ShortcutKeys", () => {
  it("renders each chord token as a key chip joined by +", () => {
    const { container } = render(<ShortcutKeys keys={["Ctrl+Shift+P"]} />);
    expect([...container.querySelectorAll("kbd")].map((k) => k.textContent)).toEqual(["Ctrl", "Shift", "P"]);
    expect(container).toHaveTextContent("Ctrl+Shift+P");
  });

  it("separates alternative chords with /", () => {
    const { container } = render(<ShortcutKeys keys={["Ctrl+Shift+P", "Ctrl+K"]} />);
    expect(container).toHaveTextContent("Ctrl+Shift+P/Ctrl+K");
  });

  it("shows arrow and Escape keys with their symbols", () => {
    const { container } = render(<ShortcutKeys keys={["Ctrl+Alt+ArrowLeft", "Escape"]} />);
    expect([...container.querySelectorAll("kbd")].map((k) => k.textContent)).toEqual(["Ctrl", "Alt", "←", "Esc"]);
  });
});
