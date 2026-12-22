import { describe, expect, it } from "vitest";
import { attentionAnswers } from "./attentionApproval";

const answers = (options: string[], complete = true) => attentionAnswers({ options, complete });

describe("attentionAnswers", () => {
  it("offers both answers of a yes/no prompt, in the agent's words", () => {
    expect(answers(["Yes", "No, and tell Claude what to do differently"])).toEqual([
      { kind: "allow", label: "Yes", keystroke: "1\r" },
      { kind: "deny", label: "No, and tell Claude what to do differently", keystroke: "2\r" },
    ]);
  });

  it("numbers each answer by its own place in the list", () => {
    expect(answers(["Approve once", "Always allow", "DENY"]).map((a) => [a.kind, a.keystroke])).toEqual([
      ["allow", "1\r"],
      ["allow", "2\r"],
      ["deny", "3\r"],
    ]);
    expect(answers(["Deny", "Allow once"]).map((a) => [a.kind, a.keystroke])).toEqual([
      ["deny", "1\r"],
      ["allow", "2\r"],
    ]);
  });

  it("offers nothing for a prompt that was not fully read", () => {
    expect(answers(["Yes", "No"], false)).toEqual([]);
  });

  it.each([
    ["no options", []],
    ["a single option", ["Yes"]],
    ["more than three options", ["Yes", "Yes, always", "No", "No, and explain"]],
    ["no denial", ["Yes", "Yes, always"]],
    ["no approval", ["Deny", "No, tell Claude what to do"]],
    ["an option it cannot place", ["Yes", "Type something.", "No"]],
    ["unknown wording", ["Continue", "Cancel"]],
  ])("offers nothing for %s", (_name, options) => {
    expect(answers(options)).toEqual([]);
  });
});
