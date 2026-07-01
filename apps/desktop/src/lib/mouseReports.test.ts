import { describe, it, expect } from "vitest";
import { isHoverMouseReport } from "./mouseReports";

describe("isHoverMouseReport", () => {
  it("matches a pure hover move (motion bit set, no button)", () => {
    expect(isHoverMouseReport("\x1b[<35;10;20M")).toBe(true);
  });

  it("does not match a button press", () => {
    expect(isHoverMouseReport("\x1b[<0;10;20M")).toBe(false);
  });

  it("does not match a drag (motion bit set, button held)", () => {
    expect(isHoverMouseReport("\x1b[<32;5;5M")).toBe(false);
  });

  it("does not match a wheel scroll report", () => {
    expect(isHoverMouseReport("\x1b[<64;5;5M")).toBe(false);
  });

  it("does not match a button release (lowercase m suffix)", () => {
    expect(isHoverMouseReport("\x1b[<35;10;20m")).toBe(false);
  });

  it("does not match ordinary keystroke data", () => {
    expect(isHoverMouseReport("hello")).toBe(false);
  });

  it("does not match an unrelated escape sequence", () => {
    expect(isHoverMouseReport("\x1b[6n")).toBe(false);
  });
});
