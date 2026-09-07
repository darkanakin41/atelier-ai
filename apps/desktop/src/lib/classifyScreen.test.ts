import { describe, it, expect } from "vitest";
import {
  classifyScreen,
  classifyYesNoOptionLine,
  currentPromptRegion,
  currentQuestionLine,
  extractPromptOptions,
  isMetaOption,
  isOptionCursorLine,
  questionAnchorIndex,
} from "./classifyScreen";

// Mirrors herdr's `claude_code.rs` test helper: wraps content in the
// two-border prompt box that Claude renders at the bottom of the screen.
function promptBoxBelow(above: string): string {
  return `${above}\n────────────────────────────────\n❯ \n────────────────────────────────\n`;
}

describe("classifyScreen", () => {
  describe("idle composer (the bare-❯ bug)", () => {
    it("classifies an idle composer prompt box as 'done', not 'blocked'", () => {
      const screen = promptBoxBelow("● Hey. What do you want to work on?");
      expect(classifyScreen(screen)).toBe("done");
    });

    it("does not treat the composer's own ❯ as a blocking selection", () => {
      const screen = promptBoxBelow("● All set.");
      expect(classifyScreen(screen)).not.toBe("blocked");
    });

    it("treats the search prompt as idle", () => {
      expect(classifyScreen("⌕ Search…")).toBe("done");
    });

    it("treats the ctrl+r toggle hint as idle", () => {
      expect(classifyScreen("ctrl+r to toggle something")).toBe("done");
    });

    it("falls back to 'done' when nothing recognisable is on screen", () => {
      expect(classifyScreen("just some plain output")).toBe("done");
    });

    it("does not treat two rules without a ❯ between them as a prompt box", () => {
      const screen =
        "section one\n────────────────────────────────\nsection two\n────────────────────────────────\nmore";
      expect(classifyScreen(screen)).toBe("done");
    });

    it("classifies a prompt box with nothing above it as 'done'", () => {
      const screen = "────────────────────────────────\n❯ \n────────────────────────────────";
      expect(classifyScreen(screen)).toBe("done");
    });

    it("treats a long rule with a trailing annotation as a border", () => {
      const screen = "● done\n──────────────────────────────── top\n❯ \n──────────────────────────────── end";
      expect(classifyScreen(screen)).toBe("done");
    });
  });

  describe("working chrome (the premature-done bug)", () => {
    it("classifies 'esc to interrupt' chrome as working", () => {
      const screen = promptBoxBelow("● Thinking…\n\nesc to interrupt");
      expect(classifyScreen(screen)).toBe("working");
    });

    it("classifies 'ctrl+c to interrupt' chrome as working", () => {
      const screen = promptBoxBelow("● Working\n\nctrl+c to interrupt");
      expect(classifyScreen(screen)).toBe("working");
    });

    it("classifies a 'N shell still running' status line as working", () => {
      const screen = promptBoxBelow(
        "● Started. I'll tell you when it finishes.\n\n✻ Crunched for 7s · 1 shell still running",
      );
      expect(classifyScreen(screen)).toBe("working");
    });

    it("classifies a 'N local agents still running' status line as working", () => {
      const screen = promptBoxBelow(
        "● Hey. What do you want to work on?\n\n✻ Worked for 4s · 2 local agents still running",
      );
      expect(classifyScreen(screen)).toBe("working");
    });

    it("classifies a spinner glyph + ellipsis activity line as working", () => {
      const screen = promptBoxBelow("✶ Pouncing… (3s)");
      expect(classifyScreen(screen)).toBe("working");
    });

    it("does not treat the agent-picker shell count as working", () => {
      const screen = promptBoxBelow("  ~/P/herdr ⎇ master ▱▱▱▱▱ 0%\n  1 shell · ← for agents");
      expect(classifyScreen(screen)).toBe("done");
    });

    it("does not treat a stale 'shell still running' line above newer output as working", () => {
      const screen = promptBoxBelow(
        "● Started. I'll tell you when it finishes.\n\n✻ Crunched for 7s · 1 shell still running\n\n● hi",
      );
      expect(classifyScreen(screen)).toBe("done");
    });

    it("does not treat a zero count as a running status line", () => {
      const screen = promptBoxBelow("✻ Worked for 4s · 0 shells still running");
      expect(classifyScreen(screen)).toBe("done");
    });

    it("does not treat 'esc to interrupt' in pasted/scrollback content as working", () => {
      const screen = promptBoxBelow(
        "● Here's that log you asked about:\n\n  Processing... esc to interrupt\n  done.\n\n● All set.",
      );
      expect(classifyScreen(screen)).toBe("done");
    });

    it("does not treat 'ctrl+c to interrupt' in pasted/scrollback content as working", () => {
      const screen = promptBoxBelow(
        "● Here's that --help output:\n\n  Press ctrl+c to interrupt at any time.\n\n● All set.",
      );
      expect(classifyScreen(screen)).toBe("done");
    });

    it("classifies the interrupt phrase mixed into a non-spinner status line as working", () => {
      const screen = promptBoxBelow("Thinking (esc to interrupt)");
      expect(classifyScreen(screen)).toBe("working");
    });

    it("classifies the interrupt phrase as working when a sub-line follows it with no blank line between", () => {
      const screen = promptBoxBelow("Crunching (12s · esc to interrupt)\n  ⎿  1 background shell");
      expect(classifyScreen(screen)).toBe("working");
    });
  });

  describe("blocked forms", () => {
    it("classifies a live blocked form (enter/esc/navigate) as blocked", () => {
      const screen =
        "Select an option\n❯ 1. Yes\n  2. No\n────────────────────────────────\nenter to select · esc to cancel · ↑/↓ to navigate";
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it("classifies a confirmation prompt without a prompt box as blocked", () => {
      const screen = "Do you want to proceed?\n❯ Yes\n  No";
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it("classifies a numbered selection with a yes/no choice as blocked", () => {
      const screen = "Allow this?\n❯ 1. Yes\n  2. No, and tell Claude what to do differently";
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it("classifies a numbered Allow/Deny permission dialog as blocked", () => {
      const screen =
        "Can I get permission to run `...`?\n❯ 1. Allow\n  2. Deny\n  3. Type something.\n  4. Chat about this";
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it("does not classify an unrelated numbered menu next to 'Allow'-worded narration as blocked", () => {
      // A cursor-marked numbered line and an "allow"/"deny"-worded line
      // elsewhere on screen must belong to the SAME option for this to be a
      // real yes/no choice — otherwise ordinary pane text like "Allowed
      // tools: …" next to an unrelated numbered menu would falsely trip it.
      const screen = "❯ 1. Rebuild index\n  2. Cancel\nAllowed tools: Bash, Read\n";
      expect(classifyScreen(screen)).not.toBe("blocked");
    });

    it("classifies a numbered selection under a plain '>' cursor as blocked, not just '❯'", () => {
      const screen = "Do you want to create dummy_permission_test2.txt?\n> 1. Yes\n  2. Yes, allow all edits during this session (shift+tab)\n  3. No";
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it("does not stay 'blocked' once a resolved prompt's own answer is the only 'yes' left on screen", () => {
      // Reproduces a real stuck pane: the resolved prompt's own chosen answer
      // ("1. Yes") remains visible in the viewport with no active cursor next
      // to it once Claude Code has moved on — that lingering text must not
      // keep classifying the pane as still blocked.
      const screen = [
        "Do you want to create dummy_permission_test.txt?",
        "1. Yes",
        "2. No",
        "",
        "Wrote 1 line to dummy_permission_test.txt",
      ].join("\n");
      expect(classifyScreen(screen)).toBe("done");
    });

    it("detects a live blocked form sitting below earlier output", () => {
      const screen =
        "● Here is a diff\n────────────────────────────────\nApply this change?\n❯ 1. Yes\n  2. No\nenter to select · esc to cancel · arrow keys to navigate";
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it.each([
      "do you want to proceed?",
      "would you like to proceed?",
      "waiting for permission",
      "do you want to allow this connection?",
      "tab to amend",
      "ctrl+e to explain",
      "review your answers",
      "skip interview and plan immediately",
    ])("classifies the %j permission/interview prompt as blocked", (marker) => {
      // No cursor line follows, so this exercises isTrailingPhrase directly —
      // "do you want to proceed?" in particular would otherwise only ever be
      // covered via hasConfirmationPrompt's cursor-gated path (see the
      // "Do you want to proceed?\n❯ Yes\n  No" fixture above), leaving its own
      // trailing-text branch untested.
      expect(classifyScreen(`Some context\n${marker}`)).toBe("blocked");
    });

    it.each([
      "enter to select · esc to cancel · tab/arrow keys to navigate",
      "enter to select · esc to cancel · arrows to navigate",
      "enter to select · esc to cancel · ↑↓ to navigate",
    ])("recognises the navigate variant: %j", (form) => {
      expect(classifyScreen(form)).toBe("blocked");
    });

    it.each([
      "do you want to proceed?",
      "would you like to proceed?",
      "waiting for permission",
      "do you want to allow this connection?",
      "tab to amend",
      "ctrl+e to explain",
      "review your answers",
      "skip interview and plan immediately",
    ])(
      "does not stay 'blocked' once a resolved interview's %j footer is stale — newer narration printed after it",
      (marker) => {
        // Reproduces a real stuck pane: an earlier interview/confirmation was
        // already asked and resolved, but its footer text is still sitting
        // inside the currently-visible window because a later findings dump
        // hasn't scrolled it out yet. Only a LIVE footer (nothing substantive
        // after it) should classify as blocked.
        const screen = [marker, "", "Wrote 1 line to report.md", "All done, see summary above."].join("\n");
        expect(classifyScreen(screen)).toBe("done");
      },
    );

    it("still classifies as blocked when the SAME marker's live occurrence follows a stale one", () => {
      const screen = [
        "review your answers",
        "",
        "Some narration printed after the stale footer.",
        "",
        "review your answers",
      ].join("\n");
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it("still classifies as blocked when the live footer sits inside a rounded box border, not a straight rule", () => {
      // Claude's interview/plan picker renders inside a rounded box (╭─│─╰),
      // not the straight ─── rules the composer/prompt box uses — a footer
      // followed only by that box's own bottom border is still live.
      const screen = [
        "Some narration",
        "╭──────────────────────────────╮",
        "│ Tab to amend                  │",
        "╰──────────────────────────────╯",
      ].join("\n");
      expect(classifyScreen(screen)).toBe("blocked");
    });

    it("still classifies as blocked when other recognized trailing chrome (an unnumbered option list) follows the footer", () => {
      const screen = ["Review your answers", "❯ Yes", "  No"].join("\n");
      expect(classifyScreen(screen)).toBe("blocked");
    });
  });

  describe("running status lines", () => {
    it("classifies a glyph-prefixed 'Waiting for N background agents' line as working", () => {
      const screen = promptBoxBelow("✻ Waiting for 2 background agents to finish");
      expect(classifyScreen(screen)).toBe("working");
    });

    it("classifies a plain singular 'Waiting for 1 background agent' line as working", () => {
      const screen = promptBoxBelow("Waiting for 1 background agent to finish");
      expect(classifyScreen(screen)).toBe("working");
    });

    it("does not treat 'Waiting for 0 background agents' as working", () => {
      const screen = promptBoxBelow("Waiting for 0 background agents to finish");
      expect(classifyScreen(screen)).toBe("done");
    });

    it("classifies the singular 'N local agent still running' form as working", () => {
      const screen = promptBoxBelow("✻ Worked for 4s · 1 local agent still running");
      expect(classifyScreen(screen)).toBe("working");
    });
  });
});

describe("isOptionCursorLine", () => {
  it("recognizes the '❯' cursor", () => {
    expect(isOptionCursorLine("❯ 1. Yes")).toBe(true);
  });

  it("recognizes a plain '>' cursor — some builds render this instead of '❯'", () => {
    expect(isOptionCursorLine("> 1. Yes")).toBe(true);
  });

  it("returns false for a non-cursor line", () => {
    expect(isOptionCursorLine("  2. No")).toBe(false);
  });
});

describe("classifyYesNoOptionLine", () => {
  it("classifies an exact 'yes' option under a plain '>' cursor", () => {
    expect(classifyYesNoOptionLine("> 1. Yes")).toEqual({ kind: "yes", isExact: true });
  });

  it("classifies a non-exact 'yes, allow all edits…' variant under a plain '>' cursor", () => {
    expect(classifyYesNoOptionLine("> 1. Yes, allow all edits during this session (shift+tab)")).toEqual({
      kind: "yes",
      isExact: false,
    });
  });

  it("classifies an exact 'no' option with no cursor at all", () => {
    expect(classifyYesNoOptionLine("  3. No")).toEqual({ kind: "no", isExact: true });
  });

  it("classifies an exact 'allow' option as 'yes'", () => {
    expect(classifyYesNoOptionLine("❯ 1. Allow")).toEqual({ kind: "yes", isExact: true });
  });

  it("classifies an exact 'deny' option as 'no'", () => {
    expect(classifyYesNoOptionLine("  2. Deny")).toEqual({ kind: "no", isExact: true });
  });

  it("classifies a non-exact 'allow all edits…' variant as a non-exact 'yes'", () => {
    expect(classifyYesNoOptionLine("  1. Allow all edits during this session")).toEqual({
      kind: "yes",
      isExact: false,
    });
  });

  it("returns null for purely informational options like 'Type something.'", () => {
    expect(classifyYesNoOptionLine("  3. Type something.")).toBeNull();
  });

  it("returns null for purely informational options like 'Chat about this'", () => {
    expect(classifyYesNoOptionLine("  4. Chat about this")).toBeNull();
  });

  it("classifies a non-exact 'deny, and tell claude…' variant as a non-exact 'no'", () => {
    expect(classifyYesNoOptionLine("  2. Deny, and tell Claude what to do differently")).toEqual({
      kind: "no",
      isExact: false,
    });
  });
});

describe("currentPromptRegion", () => {
  it("returns the whole screen when no question anchor phrase is present", () => {
    const screen = "Test permission request again — which one this time?\n❯ 1. Read a file";
    expect(currentPromptRegion(screen)).toBe(screen);
  });

  it("anchors on the last question phrase, dropping earlier resolved prompts", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n\nCan I get permission to run `rm -rf .`?\n❯ 1. Allow";
    expect(currentPromptRegion(screen).startsWith("Can I get permission")).toBe(true);
  });
});

describe("isMetaOption", () => {
  it("flags 'Type something.' as meta", () => {
    expect(isMetaOption("Type something.")).toBe(true);
  });

  it("flags other 'type …' phrasings as meta", () => {
    expect(isMetaOption("Type your own response")).toBe(true);
  });

  it("flags 'Chat about this' as meta", () => {
    expect(isMetaOption("Chat about this")).toBe(true);
  });

  it("flags other 'chat about …' phrasings as meta", () => {
    expect(isMetaOption("Chat about this instead")).toBe(true);
  });

  it("does not flag an unrelated label starting with 'type'-like text as meta", () => {
    expect(isMetaOption("Typescript migration")).toBe(false);
  });

  it("does not flag a genuine option label as meta", () => {
    expect(isMetaOption("Read a file")).toBe(false);
    expect(isMetaOption("Yes")).toBe(false);
  });
});

describe("extractPromptOptions", () => {
  it("extracts every numbered option's real label text from a genuine N-option menu", () => {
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
    expect(extractPromptOptions(screen)).toEqual([
      { lineIndex: 1, label: "Read a file", number: "1", isCursor: true },
      { lineIndex: 3, label: "Run a shell command", number: "2", isCursor: false },
      { lineIndex: 5, label: "Write a file", number: "3", isCursor: false },
      { lineIndex: 7, label: "Type something.", number: "4", isCursor: false },
      { lineIndex: 9, label: "Chat about this", number: "5", isCursor: false },
    ]);
  });

  it("extracts the plain unnumbered Yes/No shape by reusing classifyYesNoOptionLine", () => {
    const screen = "Proceed?\n❯ Yes\n  No\n";
    expect(extractPromptOptions(screen)).toEqual([
      { lineIndex: 1, label: "Yes", number: undefined, isCursor: true },
      { lineIndex: 2, label: "No", number: undefined, isCursor: false },
    ]);
  });

  it("ignores plain narration lines with no cursor and no leading number", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\nWrote 1 line to file.txt";
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("anchors to the current prompt, ignoring an earlier resolved prompt's own options", () => {
    const screen = [
      "Do you want to create dummy_permission_test.txt?",
      "> 1. Yes",
      "  2. No",
      "",
      "Do you want to create dummy_permission_test2.txt?",
      "> 1. Yes",
      "  2. Yes, allow all edits during this session (shift+tab)",
      "  3. No",
    ].join("\n");
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual([
      "Yes",
      "Yes, allow all edits during this session (shift+tab)",
      "No",
    ]);
  });

  it("skips a numbered option line whose label strips to empty", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2.\n  3. No";
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("does not mistake a decimal number for an option digit", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n\n1.5 seconds elapsed";
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("stops the option block at narration that merely looks yes/no-shaped, not just when no cursor exists", () => {
    // "Nothing to commit" and "No files changed" sit right below a real,
    // resolved-looking Yes/No prompt in the same viewport — neither must be
    // swept in as an option of that prompt.
    const screen = [
      "Do you want to proceed?",
      "❯ 1. Yes",
      "  2. No",
      "",
      "Nothing to commit, working tree clean",
      "No files changed",
    ].join("\n");
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("does not pull in an unrelated numbered list printed above the real menu", () => {
    const screen = [
      "Here is my plan:",
      "  1. Refactor the parser",
      "  2. Add tests",
      "Which one this time?",
      "❯ 1. Read a file",
      "  2. Write a file",
    ].join("\n");
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Read a file", "Write a file"]);
  });

  it("still excludes an unrelated numbered list even with no separating narration line", () => {
    // Same shape as above, but with nothing but the two lists back to back —
    // it's the numbering sequence itself (2 -> 1 breaks the run), not a
    // convenient boundary line, that must stop the walk.
    const screen = ["  1. Refactor the parser", "  2. Add tests", "❯ 1. Read a file", "  2. Write a file"].join(
      "\n",
    );
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Read a file", "Write a file"]);
  });

  it("excludes narration that looks yes/no-shaped even when directly adjacent to the cursor, no separator needed", () => {
    const screen = ["No files changed", "❯ Yes", "  No"].join("\n");
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("anchors on the last cursor line that is itself option-shaped, ignoring a stray unrelated cursor below it", () => {
    // A shell prompt echoed into the pane ("> git log") also matches the
    // cursor glyph but isn't part of the menu — it must not hijack the
    // anchor and wipe out the real options.
    const screen = ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "narration", "> git log"].join("\n");
    expect(extractPromptOptions(screen).map((o) => o.label)).toEqual(["Yes", "No"]);
  });
});

describe("classifyYesNoOptionLine word-boundary guard", () => {
  it("does not classify narration merely starting with 'no'/'yes' letters as an option", () => {
    expect(classifyYesNoOptionLine("Nothing to commit, working tree clean")).toBeNull();
    expect(classifyYesNoOptionLine("Yesterday's log")).toBeNull();
  });

  it("does not classify plain narration that starts with 'No'/'Yes' as a word but isn't a broaden-scope variant", () => {
    expect(classifyYesNoOptionLine("No files changed")).toBeNull();
    expect(classifyYesNoOptionLine("Yes men rarely succeed")).toBeNull();
  });

  it("still classifies the real broaden-scope and allow-all variants", () => {
    expect(classifyYesNoOptionLine("Yes, and don't ask again")).toEqual({ kind: "yes", isExact: false });
    expect(classifyYesNoOptionLine("No, and tell Claude what to do differently")).toEqual({
      kind: "no",
      isExact: false,
    });
    expect(classifyYesNoOptionLine("Allow all edits during this session")).toEqual({
      kind: "yes",
      isExact: false,
    });
  });
});

describe("currentQuestionLine", () => {
  it("returns the last non-blank line as the likely question when no anchor phrase is present", () => {
    const screen = "Some findings dump.\nMore narration.\n\nTwo decisions are yours: pick one.\n\n";
    expect(currentQuestionLine(screen)).toBe("Two decisions are yours: pick one.");
  });

  it("scopes to the region after the LAST question anchor, ignoring an earlier resolved prompt's trailing text", () => {
    const screen = [
      "Do you want to proceed?",
      "❯ 1. Yes",
      "  2. No",
      "stale answer text left over from that resolved prompt",
      "",
      "Do you want to proceed?",
      "The live follow-up question is this one.",
    ].join("\n");
    expect(currentQuestionLine(screen)).toBe("The live follow-up question is this one.");
  });

  it("returns null when the screen is entirely blank", () => {
    expect(currentQuestionLine("\n\n   \n")).toBeNull();
  });

  it("skips a trailing uncursored option list and keybinding footer to find the actual question", () => {
    const screen = [
      "Two decisions are yours:",
      "1. Yes",
      "2. No",
      "Tab/arrow keys to navigate · Enter to select · Esc to cancel",
    ].join("\n");
    expect(currentQuestionLine(screen)).toBe("Two decisions are yours:");
  });

  it("skips a cursor-marked option list below the question too, not just an uncursored one", () => {
    const screen = ["Do you want to proceed?", "❯ 1. Yes", "  2. No"].join("\n");
    expect(currentQuestionLine(screen)).toBe("Do you want to proceed?");
  });

  it("returns the anchor line's full text, not clipped to the character offset the anchor phrase starts at", () => {
    const screen = "● Claude asks: do you want to proceed with the rebase?\n❯ 1. Yes\n  2. No";
    expect(currentQuestionLine(screen)).toBe("● Claude asks: do you want to proceed with the rebase?");
  });

  it("accepts a precomputed anchor index and produces the same result as computing it internally", () => {
    const screen = ["Do you want to proceed?", "❯ 1. Yes", "  2. No"].join("\n");
    const idx = questionAnchorIndex(screen);
    expect(currentQuestionLine(screen, idx)).toBe(currentQuestionLine(screen));
  });
});

describe("questionAnchorIndex", () => {
  it("returns the index of the last question anchor phrase, matching lastQuestionAnchorIndex on the lowercased screen", () => {
    const screen = "Some narration.\nDo You Want To Proceed?\n❯ 1. Yes\n  2. No";
    expect(questionAnchorIndex(screen)).toBe(screen.toLowerCase().indexOf("do you want to"));
  });

  it("returns -1 when no anchor phrase is present", () => {
    expect(questionAnchorIndex("Some findings dump.\nNo anchor here.")).toBe(-1);
  });

  it("feeding its result into extractPromptOptions/currentQuestionLine matches calling them with no idx at all", () => {
    const screen = ["Do you want to proceed?", "❯ 1. Yes", "  2. No"].join("\n");
    const idx = questionAnchorIndex(screen);
    expect(extractPromptOptions(screen, idx)).toEqual(extractPromptOptions(screen));
    expect(currentQuestionLine(screen, idx)).toBe(currentQuestionLine(screen));
  });
});
