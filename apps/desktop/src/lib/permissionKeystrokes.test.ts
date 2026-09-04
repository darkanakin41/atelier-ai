import { describe, it, expect } from "vitest";
import { actionableOptions, computeOptionKeystrokes, parsePermissionPrompt } from "./permissionKeystrokes";
import { currentQuestionLine } from "./classifyScreen";

describe("computeOptionKeystrokes", () => {
  it("selects a numbered option by its digit, not by replaying arrow presses", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
    expect(computeOptionKeystrokes(screen, { label: "Yes", number: "1" })).toBe("1\r");
  });

  it("selects a numbered option by its digit even when the cursor is elsewhere", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
    expect(computeOptionKeystrokes(screen, { label: "No", number: "2" })).toBe("2\r");
  });

  it("selects option 1 by digit when the cursor is already on option 2", () => {
    const screen = "Do you want to proceed?\n  1. Yes\n❯ 2. No\n";
    expect(computeOptionKeystrokes(screen, { label: "Yes", number: "1" })).toBe("1\r");
  });

  it("falls back to arrow navigation for the plain (unnumbered) yes/no shape", () => {
    const screen = "Proceed?\n❯ Yes\n  No\n";
    expect(computeOptionKeystrokes(screen, { label: "Yes" })).toBe("\r");
    expect(computeOptionKeystrokes(screen, { label: "No" })).toBe("\x1b[B\r");
  });

  it("repeats Down the right number of times for an unnumbered multi-line hop", () => {
    const screen = "❯ No\n  No, and tell Claude what to do differently\n  Yes\n";
    expect(computeOptionKeystrokes(screen, { label: "Yes" })).toBe("\x1b[B\x1b[B\r");
  });

  it("repeats Up the right number of times for an unnumbered multi-line hop", () => {
    const screen = "  Yes\n  No, and tell Claude what to do differently\n❯ No\n";
    expect(computeOptionKeystrokes(screen, { label: "Yes" })).toBe("\x1b[A\x1b[A\r");
  });

  it("returns null when no recognizable option list is present", () => {
    const screen = "Do you want to proceed? (y/n)\n";
    expect(computeOptionKeystrokes(screen, { label: "Yes" })).toBeNull();
  });

  it("returns null when an option list is present but nothing is visibly highlighted", () => {
    const screen = "  1. Yes\n  2. No\n";
    expect(computeOptionKeystrokes(screen, { label: "No", number: "2" })).toBeNull();
  });

  it("recognizes a plain '>' cursor, not just '❯', and selects by digit", () => {
    const screen = "Do you want to create dummy_permission_test2.txt?\n> 1. Yes\n  2. Yes, allow all edits during this session (shift+tab)\n  3. No\n";
    expect(computeOptionKeystrokes(screen, { label: "Yes", number: "1" })).toBe("1\r");
    expect(computeOptionKeystrokes(screen, { label: "No", number: "3" })).toBe("3\r");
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
    expect(computeOptionKeystrokes(screen, { label: "No", number: "3" })).toBe("3\r");
  });

  it("returns null when the wanted option isn't present at all", () => {
    const screen = "❯ 1. Yes\n";
    expect(computeOptionKeystrokes(screen, { label: "No", number: "2" })).toBeNull();
  });

  it("selects the numbered 'Allow' option, ignoring the informational options", () => {
    const screen =
      "Can I get permission to run `...`?\n❯ 1. Allow\n  2. Deny\n  3. Type something.\n  4. Chat about this\n";
    expect(computeOptionKeystrokes(screen, { label: "Allow", number: "1" })).toBe("1\r");
  });

  it("selects the numbered 'Deny' option, ignoring the informational options", () => {
    const screen =
      "Can I get permission to run `...`?\n❯ 1. Allow\n  2. Deny\n  3. Type something.\n  4. Chat about this\n";
    expect(computeOptionKeystrokes(screen, { label: "Deny", number: "2" })).toBe("2\r");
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
    expect(computeOptionKeystrokes(screen, { label: "Allow", number: "1" })).toBe("1\r");
    expect(computeOptionKeystrokes(screen, { label: "Deny", number: "2" })).toBe("2\r");
  });

  it("selects the right real-labeled option out of a genuine N-option (non yes/no) menu", () => {
    const screen = [
      "Test permission request again — which one this time?",
      "❯ 1. Read a file",
      "    Ask permission to read an arbitrary file, e.g. README.md",
      "  2. Run a shell command",
      "    Ask permission to run a harmless shell command, e.g. ls",
      "  3. Write a file",
      "    Ask permission to write/create a test file again",
      "  4. Type something.",
      "",
      "  5. Chat about this",
    ].join("\n");
    expect(computeOptionKeystrokes(screen, { label: "Run a shell command", number: "2" })).toBe("2\r");
    expect(computeOptionKeystrokes(screen, { label: "Write a file", number: "3" })).toBe("3\r");
  });

  it("returns null for a meta option ('Type something.'/'Chat about this') even though it's on screen", () => {
    const screen = [
      "Test permission request again — which one this time?",
      "❯ 1. Read a file",
      "  2. Run a shell command",
      "  3. Write a file",
      "  4. Type something.",
      "  5. Chat about this",
    ].join("\n");
    expect(computeOptionKeystrokes(screen, { label: "Type something.", number: "4" })).toBeNull();
    expect(computeOptionKeystrokes(screen, { label: "Chat about this", number: "5" })).toBeNull();
  });

  it("returns null (the click-time staleness guard) when the option no longer matches the fresh screen", () => {
    // Rendered against a 3-option screen ("Write a file" was option 3); by
    // click time the screen has changed shape and option 3 is something else
    // entirely — must not blindly send "3\r".
    const staleScreen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
    expect(computeOptionKeystrokes(staleScreen, { label: "Write a file", number: "3" })).toBeNull();
  });

  it("never sends a digit derived from narration below a resolved-looking prompt", () => {
    // "Nothing to commit"/"No files changed"/"1.5 seconds elapsed" must never
    // be treated as options 1/2/3 of the real Yes/No prompt above them.
    const screen = [
      "Do you want to proceed?",
      "❯ 1. Yes",
      "  2. No",
      "",
      "Nothing to commit, working tree clean",
      "No files changed",
      "1.5 seconds elapsed",
    ].join("\n");
    expect(computeOptionKeystrokes(screen, { label: "Yes", number: "1" })).toBe("1\r");
    expect(computeOptionKeystrokes(screen, { label: "No files changed", number: "1" })).toBeNull();
  });

  it("never sends a digit derived from an unrelated numbered list printed above the real menu", () => {
    const screen = [
      "Here is my plan:",
      "  1. Refactor the parser",
      "  2. Add tests",
      "Which one this time?",
      "❯ 1. Read a file",
      "  2. Write a file",
    ].join("\n");
    expect(computeOptionKeystrokes(screen, { label: "Write a file", number: "2" })).toBe("2\r");
    expect(computeOptionKeystrokes(screen, { label: "Add tests", number: "2" })).toBeNull();
  });
});

describe("actionableOptions", () => {
  it("excludes meta options from the actionable list", () => {
    const screen = [
      "Test permission request again — which one this time?",
      "❯ 1. Read a file",
      "  2. Run a shell command",
      "  3. Write a file",
      "  4. Type something.",
      "  5. Chat about this",
    ].join("\n");
    const labels = actionableOptions(screen).map((o) => o.label);
    expect(labels).toEqual(["Read a file", "Run a shell command", "Write a file"]);
  });

  it("returns an empty list when nothing is visibly highlighted, agreeing with computeOptionKeystrokes' own refusal", () => {
    const screen = "Do you want to proceed?\n  1. Yes\n  2. No\n";
    expect(actionableOptions(screen)).toEqual([]);
  });
});

describe("parsePermissionPrompt", () => {
  it("returns the same options actionableOptions would, and the same question line currentQuestionLine would", () => {
    const screen = [
      "Test permission request again — which one this time?",
      "❯ 1. Read a file",
      "  2. Run a shell command",
      "  3. Write a file",
      "  4. Type something.",
      "  5. Chat about this",
    ].join("\n");
    const parsed = parsePermissionPrompt(screen);
    expect(parsed.options.map((o) => o.label)).toEqual(actionableOptions(screen).map((o) => o.label));
    expect(parsed.questionLine).toBe(currentQuestionLine(screen));
  });

  it("falls back to a null question line and an empty option list for a screen with no readable question text at all", () => {
    const parsed = parsePermissionPrompt("");
    expect(parsed.options).toEqual([]);
    expect(parsed.questionLine).toBeNull();
  });
});
