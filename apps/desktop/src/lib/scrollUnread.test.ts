import { describe, expect, it, vi } from "vitest";
import { scrollUnread } from "./scrollUnread";

function box(top: number, bottom: number) {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect;
  el.scrollBy = vi.fn() as typeof el.scrollBy;
  el.scrollIntoView = vi.fn();
  return el;
}

describe("scrollUnread", () => {
  it("leaves a target whose end is on screen", () => {
    const viewport = box(0, 100);
    expect(scrollUnread(box(10, 101), viewport)).toBe(false);
    expect(viewport.scrollBy).not.toHaveBeenCalled();
  });

  it("moves less than one screen towards an end below the fold", () => {
    const viewport = box(0, 100);
    expect(scrollUnread(box(10, 400), viewport)).toBe(true);
    expect(viewport.scrollBy).toHaveBeenCalledWith({ top: 68 });
  });

  it("returns to a target that was scrolled past", () => {
    const target = box(-300, -10);
    expect(scrollUnread(target, box(0, 100))).toBe(true);
    expect(target.scrollIntoView).toHaveBeenCalled();
  });
});
