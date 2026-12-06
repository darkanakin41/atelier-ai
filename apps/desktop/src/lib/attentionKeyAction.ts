/**
 * Pure decision for the Attention Queue's keydown handler. Keeping it out of
 * the component makes the confirm-vs-open rules testable without rendering.
 *
 * Enter only opens the pane when nothing is pending: once an approval is
 * awaiting confirmation it confirms instead, so a second A or Enter finishes
 * the decision rather than navigating away from the queue.
 */
export type AttentionQueueKeyAction =
  | { type: "move"; delta: 1 | -1 }
  | { type: "open" }
  | { type: "close" }
  | { type: "cancelConfirm" }
  | { type: "requestApprove" }
  | { type: "confirmApprove" }
  | { type: "deny" }
  | { type: "flag" }
  | { type: "mute" }
  | { type: "snooze" }
  | { type: "handoff" }
  | { type: "review" }
  | { type: "ignore" };

export type AttentionQueueKeyInput = {
  key: string;
  hasModifier: boolean;
  // A focused button already handles its own Enter/Space activation.
  onButton: boolean;
  hasActive: boolean;
  awaitingConfirm: boolean;
  canApprove: boolean;
  canDeny: boolean;
  canFlag: boolean;
  canMute: boolean;
  canSnooze: boolean;
  canHandoff: boolean;
  canReview: boolean;
};

const IGNORE: AttentionQueueKeyAction = { type: "ignore" };

export function attentionQueueKeyAction(input: AttentionQueueKeyInput): AttentionQueueKeyAction {
  if (input.hasModifier) return IGNORE;

  switch (input.key) {
    case "j":
    case "ArrowDown":
      return { type: "move", delta: 1 };
    case "k":
    case "ArrowUp":
      return { type: "move", delta: -1 };
    case "Enter":
      if (input.onButton || !input.hasActive) return IGNORE;
      return input.awaitingConfirm ? { type: "confirmApprove" } : { type: "open" };
    case "Escape":
      return input.awaitingConfirm ? { type: "cancelConfirm" } : { type: "close" };
    case "a":
      if (!input.canApprove) return IGNORE;
      return input.awaitingConfirm ? { type: "confirmApprove" } : { type: "requestApprove" };
    case "d":
      return input.canDeny ? { type: "deny" } : IGNORE;
    case "f":
      return input.canFlag ? { type: "flag" } : IGNORE;
    case "m":
      return input.canMute ? { type: "mute" } : IGNORE;
    case "s":
      return input.canSnooze ? { type: "snooze" } : IGNORE;
    case "h":
      return input.canHandoff ? { type: "handoff" } : IGNORE;
    case "v":
      return input.canReview ? { type: "review" } : IGNORE;
    case "r":
      return input.hasActive ? { type: "open" } : IGNORE;
    default:
      return IGNORE;
  }
}
