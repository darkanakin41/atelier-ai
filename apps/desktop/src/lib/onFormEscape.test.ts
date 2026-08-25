import { describe, it, expect, vi, afterEach } from "vitest";
import type { KeyboardEvent } from "react";
import { onFormEscape } from "./onFormEscape";

function keyEvent(key: string): KeyboardEvent {
  return { key, stopPropagation: vi.fn() } as unknown as KeyboardEvent;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("onFormEscape", () => {
  it("closes and stops propagation on Escape", () => {
    const close = vi.fn();
    const event = keyEvent("Escape");
    onFormEscape(close)(event);
    expect(close).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys", () => {
    const close = vi.fn();
    const event = keyEvent("Enter");
    onFormEscape(close)(event);
    expect(close).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it("skips closing when a Radix dismissable layer (e.g. an open Select) is present", () => {
    const listbox = document.createElement("div");
    listbox.setAttribute("role", "listbox");
    document.body.appendChild(listbox);

    const close = vi.fn();
    onFormEscape(close)(keyEvent("Escape"));
    expect(close).not.toHaveBeenCalled();
  });
});
