import { afterEach, describe, expect, it } from "vitest";
import { isHeldKeyRepeat, isModifierKey } from "@/lib/heldKey";

const send = (type: "keydown" | "keyup", init: KeyboardEventInit) => {
  const event = new KeyboardEvent(type, { bubbles: true, ...init });
  document.body.dispatchEvent(event);
  return isHeldKeyRepeat(event);
};
const ONE = { key: "1", code: "Digit1" };

describe("isHeldKeyRepeat", () => {
  afterEach(() => void window.dispatchEvent(new Event("blur")));

  it("trusts the event's own flag", () => {
    expect(send("keydown", { ...ONE, repeat: true })).toBe(true);
  });

  it("sees a key that stays down after its modifier is released", () => {
    expect(send("keydown", { ...ONE, altKey: true })).toBe(false);
    send("keyup", { key: "Alt", code: "AltLeft" });
    expect(send("keydown", ONE)).toBe(true);
  });

  it.each([
    ["the key is released", () => send("keyup", ONE)],
    ["Cmd is released", () => send("keyup", { key: "Meta", code: "MetaLeft" })],
    ["the window loses focus", () => window.dispatchEvent(new Event("blur"))],
    ["another key is pressed", () => send("keydown", { key: "a", code: "KeyA" })],
  ])("takes the next press as a new one once %s", (_, happen) => {
    send("keydown", ONE);
    happen();
    expect(send("keydown", ONE)).toBe(false);
  });

  it("never links two keys that have no code", () => {
    send("keydown", { key: "a" });
    expect(send("keydown", { key: "b" })).toBe(false);
  });
});

it("counts the lock keys as modifiers", () => {
  expect(["Shift", "CapsLock", "NumLock", "a"].map((key) => isModifierKey(new KeyboardEvent("keydown", { key }))))
    .toEqual([true, true, true, false]);
});
