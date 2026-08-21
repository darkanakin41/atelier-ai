import { describe, it, expect } from "vitest";
import { classifyScreen, classifyYesNoOptionLine, isOptionCursorLine } from "./classifyScreen";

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
      "would you like to proceed?",
      "waiting for permission",
      "do you want to allow this connection?",
      "tab to amend",
      "ctrl+e to explain",
      "review your answers",
      "skip interview and plan immediately",
    ])("classifies the %j permission/interview prompt as blocked", (marker) => {
      expect(classifyScreen(`Some context\n${marker}`)).toBe("blocked");
    });

    it.each([
      "enter to select · esc to cancel · tab/arrow keys to navigate",
      "enter to select · esc to cancel · arrows to navigate",
      "enter to select · esc to cancel · ↑↓ to navigate",
    ])("recognises the navigate variant: %j", (form) => {
      expect(classifyScreen(form)).toBe("blocked");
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
