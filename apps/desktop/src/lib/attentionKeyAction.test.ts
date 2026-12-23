import { describe, it, expect } from "vitest";
import { attentionQueueKeyAction, type AttentionQueueKeyInput } from "./attentionKeyAction";

const BASE: AttentionQueueKeyInput = {
  key: "",
  hasModifier: false,
  onButton: false,
  hasActive: true,
  detailHidden: false,
  awaitingConfirm: false,
  canApprove: true,
  canDeny: true,
  canFlag: true,
  canMute: true,
  canSnooze: true,
  canHandoff: true,
  canReview: true,
};

function action(overrides: Partial<AttentionQueueKeyInput>) {
  return attentionQueueKeyAction({ ...BASE, ...overrides });
}

describe("attentionQueueKeyAction", () => {
  it.each(["j", "ArrowDown"])("moves down on %s", (key) => {
    expect(action({ key })).toEqual({ type: "move", delta: 1 });
  });

  it.each(["k", "ArrowUp"])("moves up on %s", (key) => {
    expect(action({ key })).toEqual({ type: "move", delta: -1 });
  });

  it("ignores every key while a modifier is held", () => {
    expect(action({ key: "a", hasModifier: true })).toEqual({ type: "ignore" });
    expect(action({ key: "Enter", hasModifier: true })).toEqual({ type: "ignore" });
  });

  it("opens on Enter when there is no pending confirmation", () => {
    expect(action({ key: "Enter" })).toEqual({ type: "open" });
  });

  it("confirms on Enter when an approval is pending", () => {
    expect(action({ key: "Enter", awaitingConfirm: true })).toEqual({ type: "confirmApprove" });
  });

  it("lets a focused button handle its own Enter", () => {
    expect(action({ key: "Enter", onButton: true })).toEqual({ type: "ignore" });
    expect(action({ key: "Enter", onButton: true, awaitingConfirm: true })).toEqual({ type: "ignore" });
  });

  it("does not open without an active item", () => {
    expect(action({ key: "Enter", hasActive: false })).toEqual({ type: "ignore" });
    expect(action({ key: "r", hasActive: false })).toEqual({ type: "ignore" });
  });

  it("requests approval on the first A and confirms on the second", () => {
    expect(action({ key: "a" })).toEqual({ type: "requestApprove" });
    expect(action({ key: "a", awaitingConfirm: true })).toEqual({ type: "confirmApprove" });
  });

  it("ignores A when the prompt is not safe to approve", () => {
    expect(action({ key: "a", canApprove: false })).toEqual({ type: "ignore" });
    expect(action({ key: "a", canApprove: false, awaitingConfirm: true })).toEqual({
      type: "ignore",
    });
  });

  it("denies with D only when denial is available", () => {
    expect(action({ key: "d" })).toEqual({ type: "deny" });
    expect(action({ key: "d", canDeny: false })).toEqual({ type: "ignore" });
  });

  it("cancels a pending confirmation with Escape before closing", () => {
    expect(action({ key: "Escape", awaitingConfirm: true })).toEqual({ type: "cancelConfirm" });
    expect(action({ key: "Escape" })).toEqual({ type: "close" });
  });

  it.each([
    ["f", "flag", "canFlag"],
    ["m", "mute", "canMute"],
    ["s", "snooze", "canSnooze"],
    ["h", "handoff", "canHandoff"],
    ["v", "review", "canReview"],
  ] as const)("maps %s to %s only when available", (key, type, capability) => {
    expect(action({ key })).toEqual({ type });
    expect(action({ key, [capability]: false })).toEqual({ type: "ignore" });
  });

  it("replies by opening the pane on R", () => {
    expect(action({ key: "r" })).toEqual({ type: "open" });
  });

  it("ignores unknown keys", () => {
    expect(action({ key: "q" })).toEqual({ type: "ignore" });
  });

  describe("while the detail is hidden", () => {
    it.each(["a", "d", "Enter"])("only shows the detail on %s", (key) => {
      expect(action({ key, detailHidden: true })).toEqual({ type: "showDetail" });
      expect(action({ key, detailHidden: true, awaitingConfirm: true })).toEqual({ type: "showDetail" });
      expect(action({ key, detailHidden: true, canApprove: false, canDeny: false })).toEqual({ type: "showDetail" });
    });

    it("never answers from a focused row", () => {
      expect(action({ key: "a", detailHidden: true, onButton: true })).toEqual({ type: "showDetail" });
      expect(action({ key: "d", detailHidden: true, onButton: true })).toEqual({ type: "showDetail" });
      expect(action({ key: "Enter", detailHidden: true, onButton: true })).toEqual({ type: "ignore" });
    });
  });
});
