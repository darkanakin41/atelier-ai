import { describe, it, expect } from "vitest";
import { computeApprovalKeystrokes } from "./permissionKeystrokes";

describe("computeApprovalKeystrokes", () => {
  it("selects a numbered 'Yes' option by its digit, not by replaying arrow presses", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("1\r");
  });

  it("selects a numbered 'No' option by its digit even when the cursor is elsewhere", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("2\r");
  });

  it("selects option 1 by digit when the cursor is already on option 2", () => {
    const screen = "Do you want to proceed?\n  1. Yes\n❯ 2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("1\r");
  });

  it("selects option 2 by digit when it's already the cursor", () => {
    const screen = "Do you want to proceed?\n  1. Yes\n❯ 2. No\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("2\r");
  });

  it("falls back to arrow navigation for the plain (unnumbered) yes/no shape", () => {
    const screen = "Proceed?\n❯ Yes\n  No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\r");
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("\x1b[B\r");
  });

  it("prefers the exact numbered 'no' option over a 'no, and tell claude…' variant", () => {
    const screen = "❯ 1. Yes\n  2. No\n  3. No, and tell Claude what to do differently\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("2\r");
  });

  it("falls back to a numbered 'yes, and…' variant when no exact 'yes' option exists", () => {
    const screen = "❯ 1. Yes, and don't ask again\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("1\r");
  });

  it("falls back to an unnumbered 'no, and tell claude…' variant when no exact 'no' option exists", () => {
    const screen = "❯ Yes\n  No, and tell Claude what to do differently\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("\x1b[B\r");
  });

  it("repeats Down the right number of times for an unnumbered multi-line hop", () => {
    const screen = "❯ No\n  No, and tell Claude what to do differently\n  Yes\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\x1b[B\x1b[B\r");
  });

  it("repeats Up the right number of times for an unnumbered multi-line hop", () => {
    const screen = "  Yes\n  No, and tell Claude what to do differently\n❯ No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\x1b[A\x1b[A\r");
  });

  it("returns null when no recognizable option list is present", () => {
    const screen = "Do you want to proceed? (y/n)\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBeNull();
    expect(computeApprovalKeystrokes(screen, "deny")).toBeNull();
  });

  it("returns null when an option list is present but nothing is visibly highlighted", () => {
    const screen = "  1. Yes\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBeNull();
  });

  it("recognizes a plain '>' cursor, not just '❯', and selects by digit", () => {
    const screen = "Do you want to create dummy_permission_test2.txt?\n> 1. Yes\n  2. Yes, allow all edits during this session (shift+tab)\n  3. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("1\r");
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("3\r");
  });

  it("ignores unrelated 'yes'/'no'-looking scrollback above the current prompt", () => {
    // A long pane's visible viewport can hold an earlier resolved prompt and
    // plain narration before the live one — none of it should shift the
    // target-option lookup for the actual current question below it.
    const screen = [
      "Do you want to create dummy_permission_test.txt?",
      "> 1. Yes",
      "  2. No",
      "",
      "Wrote 1 line to dummy_permission_test.txt",
      "Nothing to commit, working tree clean.",
      "Not found: dummy_permission_test3.txt",
      "",
      "Do you want to create dummy_permission_test2.txt?",
      "> 1. Yes",
      "  2. Yes, allow all edits during this session (shift+tab)",
      "  3. No",
    ].join("\n");
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("3\r");
  });

  it("returns null when the wanted option isn't present at all", () => {
    const screen = "❯ 1. Yes\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBeNull();
  });

  it("selects the numbered 'Allow' option for approve, ignoring the informational options", () => {
    const screen =
      "Can I get permission to run `...`?\n❯ 1. Allow\n  2. Deny\n  3. Type something.\n  4. Chat about this\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("1\r");
  });

  it("selects the numbered 'Deny' option for deny, ignoring the informational options", () => {
    const screen =
      "Can I get permission to run `...`?\n❯ 1. Allow\n  2. Deny\n  3. Type something.\n  4. Chat about this\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("2\r");
  });

  it("anchors on the Allow/Deny permission wording, ignoring an earlier resolved prompt still in the viewport", () => {
    const screen = [
      "Do you want to proceed?",
      "  1. Edit the file",
      "  2. Skip",
      "❯ 3. Yes",
      "  4. No",
      "",
      "Can I get permission to run `rm -rf .`?",
      "❯ 1. Allow",
      "  2. Deny",
    ].join("\n");
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("1\r");
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("2\r");
  });
});
