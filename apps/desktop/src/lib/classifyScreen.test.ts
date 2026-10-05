import { describe, it, expect } from "vitest";
import { classifyScreen } from "./classifyScreen";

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

  describe("cursor-marked yes/no option lines", () => {
    it.each([
      "❯ 1. Yes",
      "> 1. Yes",
      "> 1. Yes, allow all edits during this session (shift+tab)",
      "❯ 3. No",
      "❯ 1. Allow",
      "❯ 2. Deny",
      "❯ 1. Allow all edits during this session",
      "❯ 2. Deny, and tell Claude what to do differently",
      "❯ 1. Yes, and don't ask again",
      "❯ 2. No, and tell Claude what to do differently",
    ])("classifies %j as blocked", (line) => {
      expect(classifyScreen(line)).toBe("blocked");
    });

    it.each([
      "❯ 3. Type something.",
      "❯ 4. Chat about this",
      "❯ 1. Nothing to commit, working tree clean",
      "❯ 1. Yesterday's log",
      "❯ 1. No files changed",
      "❯ 1. Yes men rarely succeed",
    ])("does not classify %j as blocked", (line) => {
      expect(classifyScreen(line)).toBe("done");
    });

    it("does not classify a yes/no option without a cursor as blocked", () => {
      expect(classifyScreen("  1. Yes\n  2. No")).toBe("done");
    });
  });
});
