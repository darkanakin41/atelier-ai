import { describe, expect, it } from "vitest";
import { attentionApproval, type AttentionApprovalInput } from "./attentionApproval";

function attention(overrides: Partial<AttentionApprovalInput> = {}): AttentionApprovalInput {
  return {
    summary: "Claude wants to run a command",
    options: [],
    capturedAt: Date.now(),
    ...overrides,
  };
}

describe("attentionApproval", () => {
  describe("allow-first numbered sets", () => {
    it("approves a two-option yes/no prompt with 1", () => {
      expect(attentionApproval(attention({ options: ["Yes", "No"] }))).toEqual({
        kind: "approve",
        keystroke: "1\r",
      });
    });

    it("approves allow/deny wording regardless of case", () => {
      expect(attentionApproval(attention({ options: ["ALLOW once", "DENY"] }))).toEqual({
        kind: "approve",
        keystroke: "1\r",
      });
      expect(attentionApproval(attention({ options: ["Approve once", "No"] }))).toEqual({
        kind: "approve",
        keystroke: "1\r",
      });
    });

    it("approves a three-option set that includes an always-allow variant", () => {
      expect(
        attentionApproval(attention({ options: ["Approve once", "Always allow", "Deny"] })),
      ).toEqual({ kind: "approve", keystroke: "1\r" });
    });

    it("still uses the first option when it says 'don't ask again'", () => {
      expect(
        attentionApproval(
          attention({ options: ["Yes, and don't ask again for this session", "No"] }),
        ),
      ).toEqual({ kind: "approve", keystroke: "1\r" });
    });
  });

  describe("deny-first numbered sets", () => {
    it("denies with the matching option number", () => {
      expect(attentionApproval(attention({ options: ["Deny", "Allow once"] }))).toEqual({
        kind: "deny",
        keystroke: "1\r",
      });
    });

    it("refuses a denial that isn't the first option when the first is unknown", () => {
      expect(attentionApproval(attention({ options: ["Cancel", "No, stop"] }))).toBeNull();
    });

    it("refuses an ambiguous denial when another option isn't an allow variant", () => {
      expect(attentionApproval(attention({ options: ["Deny", "No, tell Claude what to do"] }))).toBeNull();
    });
  });

  describe("refusals", () => {
    it("refuses free-form prompts with no options", () => {
      expect(attentionApproval(attention({ options: [] }))).toBeNull();
    });

    it("refuses free-form prompts with a single descriptive option", () => {
      expect(
        attentionApproval(attention({ options: ["Describe what Claude should do differently"] })),
      ).toBeNull();
    });

    it("refuses prompts whose first option is neither yes nor allow", () => {
      expect(attentionApproval(attention({ options: ["Continue", "Cancel"] }))).toBeNull();
    });

    it("refuses sets with more than three options", () => {
      expect(
        attentionApproval(
          attention({ options: ["Yes", "Yes, always", "No", "Tell Claude what to do"] }),
        ),
      ).toBeNull();
    });

    it("refuses an allow-first set with no denial option", () => {
      expect(attentionApproval(attention({ options: ["Yes", "Yes, always"] }))).toBeNull();
    });

    it("refuses a deny set that isn't an allow/deny pair", () => {
      expect(attentionApproval(attention({ options: ["Deny", "Cancel"] }))).toBeNull();
    });
  });

  it("ignores capturedAt", () => {
    const options = ["Yes", "No"];
    expect(attentionApproval(attention({ options, capturedAt: 0 }))).toEqual(
      attentionApproval(attention({ options, capturedAt: 1_900_000_000_000 })),
    );
    expect(attentionApproval(attention({ options, capturedAt: undefined }))).toEqual({
      kind: "approve",
      keystroke: "1\r",
    });
  });
});
